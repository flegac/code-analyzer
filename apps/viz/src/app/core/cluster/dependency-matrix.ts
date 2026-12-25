import type { ClusterLink } from './cluster-links';

/** The uses as a table: the user in the row, what it uses in the column, in the order of the flow. */
export interface DependencyMatrix {
  /** The clusters that exchange something, those that use the others first. */
  order: readonly string[];
  uses: (row: string, column: string) => number;
  /** The most uses of a cell. */
  max: number;
}

/** Uses from one cluster to another, by user. */
function usesOf(pairs: readonly ClusterLink[]): Map<string, Map<string, number>> {
  const uses = new Map<string, Map<string, number>>();
  const add = (from: string, to: string, weight: number): void => {
    const row = uses.get(from) ?? new Map<string, number>();
    uses.set(from, row);
    if (!uses.has(to)) uses.set(to, new Map());
    if (weight > 0) row.set(to, (row.get(to) ?? 0) + weight);
  };
  for (const { from, to, forward, backward } of pairs) {
    add(from, to, forward);
    add(to, from, backward);
  }
  return uses;
}

/**
 * Orders the clusters so that as few uses as possible go back up: what only uses goes first, what is only used goes
 * last, and in a cycle the one that uses much more than it is used goes first (the greedy ordering of Eades).
 */
function flowOrder(uses: ReadonlyMap<string, ReadonlyMap<string, number>>): string[] {
  const left = new Set([...uses.keys()].sort());
  const first: string[] = [];
  const last: string[] = [];
  const out = (key: string): number => [...uses.get(key)!].reduce((sum, [to, weight]) => (left.has(to) ? sum + weight : sum), 0);
  const into = (key: string): number => [...left].reduce((sum, from) => sum + (uses.get(from)!.get(key) ?? 0), 0);
  while (left.size > 0) {
    const sink = [...left].find((key) => out(key) === 0);
    if (sink !== undefined) {
      last.unshift(sink);
      left.delete(sink);
      continue;
    }
    const next = [...left].reduce((best, key) => (out(key) - into(key) > out(best) - into(best) ? key : best));
    first.push(next);
    left.delete(next);
  }
  return [...first, ...last];
}

/**
 * `last` says the clusters used from everywhere: they close the table, whatever they use in turn. `shown` are rows
 * kept even with no exchange in `pairs` (a group whose uses are all inside it).
 */
export function dependencyMatrix(pairs: readonly ClusterLink[], last: (key: string) => boolean = () => false, shown: Iterable<string> = []): DependencyMatrix {
  const uses = usesOf(pairs);
  for (const key of shown) if (!uses.has(key)) uses.set(key, new Map());
  const max = Math.max(0, ...[...uses.values()].flatMap((row) => [...row.values()]));
  const flow = flowOrder(uses);
  const order = [...flow.filter((key) => !last(key)), ...flow.filter(last)];
  return { order, uses: (row, column) => uses.get(row)?.get(column) ?? 0, max };
}

/** One thing of the tree of the clusters: a cluster, or a node at the bottom. */
export interface TreeStep {
  id: string;
  kind: 'cluster' | 'node';
  /** What an outermost one belongs to (its sub-project), which is not a level of the walk. */
  home?: string | null;
  /** How much an element is used: the most used come first among its siblings. */
  uses?: number;
}

/**
 * The spheres below its cluster that each element is in, `chain` going from just inside the outermost sphere to it. A
 * cluster not keyed as its sphere is (a community) is stood for by the first of the chain, the same for all it holds:
 * that one is no level of its own. Where its elements start apart (the folders of a sub-project), all are levels.
 */
export function belowCluster(elements: readonly { top: string; chain: readonly string[] }[]): string[][] {
  const starts = new Map<string, Set<string | undefined>>();
  for (const { top, chain } of elements) starts.set(top, (starts.get(top) ?? new Set()).add(chain[0]));
  return elements.map(({ top, chain }) => chain.slice(chain.includes(top) ? chain.indexOf(top) + 1 : starts.get(top)!.size === 1 ? 1 : 0));
}

export type Walk = 'up' | 'down' | 'previous' | 'next';

const ROOT = '';
const keyOf = ({ kind, id }: TreeStep): string => `${kind}:${id}`;

/**
 * The tree the paths make, its children in the order they are gone through and drawn: clusters first, the biggest
 * first, then the elements, the most used first; by id between equals.
 */
function treeOf(paths: readonly (readonly TreeStep[])[]) {
  const steps = new Map<string, TreeStep>();
  const parents = new Map<string, string>();
  const children = new Map<string, Set<string>>();
  const size = new Map<string, number>();
  for (const path of paths) {
    let above = ROOT;
    for (const step of path) {
      const key = keyOf(step);
      steps.set(key, step);
      parents.set(key, above);
      children.set(above, (children.get(above) ?? new Set()).add(key));
      size.set(key, (size.get(key) ?? 0) + 1);
      above = key;
    }
  }
  const cluster = (key: string): number => (steps.get(key)!.kind === 'cluster' ? 1 : 0);
  const rank = (key: string): number => (cluster(key) ? size.get(key)! : (steps.get(key)!.uses ?? 0));
  const childrenOf = (key: string): string[] => [...(children.get(key) ?? [])].sort((a, b) => cluster(b) - cluster(a) || rank(b) - rank(a) || a.localeCompare(b));
  // those of the outermost level are only beside those of their own sub-project
  const beside = (key: string): string[] => {
    const above = parents.get(key)!;
    return childrenOf(above).filter((other) => above !== ROOT || steps.get(other)!.home === steps.get(key)!.home);
  };
  return { steps, parents, childrenOf, beside };
}

/** For every element under `step` or one beside it: the rank of that one among them. */
export function ranksBeside(paths: readonly (readonly TreeStep[])[], step: TreeStep): Map<string, number> {
  const { steps, beside } = treeOf(paths);
  if (!steps.has(keyOf(step))) return new Map();
  const ranks = new Map(beside(keyOf(step)).map((key, rank) => [key, rank] as const));
  return new Map(paths.flatMap((path) => path.flatMap((one) => (ranks.has(keyOf(one)) ? [[path.at(-1)!.id, ranks.get(keyOf(one))!] as const] : []))));
}

/**
 * Where a key press leads in the tree of the clusters, given as the way down to every node, outermost cluster first.
 * Up is the parent, down the first child, previous and next go round those of the same parent, those of the outermost
 * level staying in the same sub-project. From nothing, down, next and previous enter at the top. Null: above the top.
 */
export function walkTree(paths: readonly (readonly TreeStep[])[], current: TreeStep | null, walk: Walk): TreeStep | null {
  const { steps, parents, childrenOf, beside } = treeOf(paths);
  const at = (key: string | undefined): TreeStep | null => (key === undefined ? null : (steps.get(key) ?? null));

  const here = current && steps.has(keyOf(current)) ? keyOf(current) : null;
  if (here === null) {
    if (walk === 'up') return null;
    const top = childrenOf(ROOT);
    return at(walk === 'previous' ? top.at(-1) : top[0]);
  }
  if (walk === 'up') return at(parents.get(here));
  if (walk === 'down') return at(childrenOf(here)[0] ?? here);
  const round = beside(here);
  return at(round[(round.indexOf(here) + (walk === 'next' ? 1 : -1) + round.length) % round.length]);
}

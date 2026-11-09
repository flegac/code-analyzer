import { ancestorIds } from '../graph/detail-cut';
import type { Point } from '../cluster/cluster-bounds';

export interface TreeUse {
  source: string;
  target: string;
  weight: number;
}

export interface Branch {
  id: string;
  children: Branch[];
  /** What its uses of its brothers and sisters weigh, less what their uses of it do: the ones that use come first. */
  lead: number;
  x: number;
}

/** The branch above `id`: the nearest ancestor (by id) the tree has. */
const parentIn = (id: string, known: ReadonlySet<string>): string | undefined => ancestorIds(id).find((candidate) => known.has(candidate));

/** The branches from the top to `id`, itself included. */
function chainOf(id: string, parents: ReadonlyMap<string, string | undefined>): string[] {
  const chain: string[] = [];
  for (let current: string | undefined = id; current !== undefined; current = parents.get(current)) chain.unshift(current);
  return chain;
}

/** Where each use stands among the brothers and sisters it joins: the one that uses leads, the one that is used follows. */
function leadOf(ids: readonly string[], uses: readonly TreeUse[], parents: ReadonlyMap<string, string | undefined>): Map<string, number> {
  const lead = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const { source, target, weight } of uses) {
    if (!lead.has(source) || !lead.has(target)) continue;
    const [from, to] = [chainOf(source, parents), chainOf(target, parents)];
    let shared = 0;
    while (shared < from.length && shared < to.length && from[shared] === to[shared]) shared++;
    // one holds the other: nothing to order
    if (shared >= from.length || shared >= to.length) continue;
    lead.set(from[shared], lead.get(from[shared])! + weight);
    lead.set(to[shared], lead.get(to[shared])! - weight);
  }
  return lead;
}

/** A branch that holds leaves only: they hang under it in a column. */
export const isColumn = (branch: Branch): boolean => branch.children.length > 0 && branch.children.every((child) => child.children.length === 0);

/**
 * The tree of the folders, files and types, the parent of a node being the nearest of its ancestors (by id) that is in
 * `ids`. The brothers and sisters are in the order of their uses: the one that uses the others first, what is used last.
 */
export function buildTree(ids: readonly string[], uses: readonly TreeUse[]): Branch {
  const known = new Set(ids);
  const parents = new Map(ids.map((id) => [id, parentIn(id, known)] as const));
  const lead = leadOf(ids, uses, parents);
  const branches = new Map(ids.map((id): [string, Branch] => [id, { id, children: [], lead: lead.get(id) ?? 0, x: 0 }]));
  const top: Branch = { id: '', children: [], lead: 0, x: 0 };
  for (const id of ids) (parents.get(id) === undefined ? top : branches.get(parents.get(id)!)!).children.push(branches.get(id)!);
  for (const branch of [top, ...branches.values()]) branch.children.sort((a, b) => b.lead - a.lead || (a.id < b.id ? -1 : 1));
  return top;
}

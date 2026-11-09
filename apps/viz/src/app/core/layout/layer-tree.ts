import { ancestorIds } from '../graph/detail-cut';
import type { Point } from '../cluster/cluster-bounds';

export interface TreeUse {
  source: string;
  target: string;
  weight: number;
}

export interface LayerTreeOptions {
  /** Vertical distance between a level and the next. */
  levelGap: number;
  /** Room of a leaf along its row. */
  leaf: number;
  /** Room of a leaf in a column: the leaves of a branch that holds nothing else hang under it, one under the other. */
  row: number;
}

interface Branch {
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

const isColumn = (branch: Branch): boolean => branch.children.length > 0 && branch.children.every((child) => child.children.length === 0);

function spread(branch: Branch, next: { slot: number }, options: LayerTreeOptions): void {
  if (branch.children.length === 0 || isColumn(branch)) {
    branch.x = next.slot++ * options.leaf;
    return;
  }
  branch.children.forEach((child) => spread(child, next, options));
  branch.x = (branch.children[0].x + branch.children[branch.children.length - 1].x) / 2;
}

function place(branch: Branch, depth: number, options: LayerTreeOptions, positions: Map<string, Point>): void {
  if (branch.id !== '') positions.set(branch.id, { x: branch.x, y: -depth, z: 0 });
  if (isColumn(branch)) {
    branch.children.forEach((child, index) => positions.set(child.id, { x: branch.x, y: -depth - options.levelGap / 2 - index * options.row, z: 0 }));
    return;
  }
  branch.children.forEach((child) => place(child, depth + options.levelGap, options, positions));
}

/**
 * Hangs the tree of the folders, files and types from the top, a level per row, and the leaves of a branch that holds nothing else in a column under it. The brothers and sisters stand in the
 * order of their uses: the one that uses the others on the left, what is used on the right, so that the uses of a tree
 * that is well organised run to the right and those that run to the left stand out. The parent of a node is the nearest
 * of its ancestors (by id) that is in `ids`.
 */
export function layerTree(ids: readonly string[], uses: readonly TreeUse[], options: LayerTreeOptions): Map<string, Point> {
  const known = new Set(ids);
  const parents = new Map(ids.map((id) => [id, parentIn(id, known)] as const));
  const lead = leadOf(ids, uses, parents);
  const branches = new Map(ids.map((id): [string, Branch] => [id, { id, children: [], lead: lead.get(id) ?? 0, x: 0 }]));
  const top: Branch = { id: '', children: [], lead: 0, x: 0 };
  for (const id of ids) (parents.get(id) === undefined ? top : branches.get(parents.get(id)!)!).children.push(branches.get(id)!);
  for (const branch of [top, ...branches.values()]) branch.children.sort((a, b) => b.lead - a.lead || (a.id < b.id ? -1 : 1));

  spread(top, { slot: 0 }, options);
  const positions = new Map<string, Point>();
  place(top, 0, options, positions);
  return positions;
}

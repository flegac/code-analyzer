import type { Point } from '../../clusters/operations/cluster-bounds';
import { type Branch, type TreeUse, buildTree, isColumn } from './tree';

export type { TreeUse };

export interface LayerTreeOptions {
  /** Vertical distance between a level and the next. */
  levelGap: number;
  /** Room of a leaf along its row. */
  leaf: number;
  /** Room of a leaf in a column: the leaves of a branch that holds nothing else hang under it, one under the other. */
  row: number;
}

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
 * Hangs the tree from the top in a plane, a level per row, and the leaves of a branch that holds nothing else in a column
 * under it. The brothers and sisters stand in the order of their uses (see `buildTree`): those of a tree that is well
 * organised run to the right, those that run to the left stand out.
 */
export function layerTree(ids: readonly string[], uses: readonly TreeUse[], options: LayerTreeOptions): Map<string, Point> {
  const positions = new Map<string, Point>();
  const top = buildTree(ids, uses);
  spread(top, { slot: 0 }, options);
  place(top, 0, options, positions);
  return positions;
}

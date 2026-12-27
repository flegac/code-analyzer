import { packEnclose, packSiblings } from 'd3-hierarchy';

import type { Point } from '../../clusters/operations/cluster-bounds';
import { type Branch, type TreeUse, buildTree, isColumn } from './tree';

export interface ConeTreeOptions {
  /** The least vertical distance between a branch and what hangs under it. */
  levelGap: number;
  /** Room of a leaf: the radius of the disc it covers. */
  leaf: number;
  /** Room of a leaf in a column: the leaves of a branch that holds nothing else hang under it, one under the other. */
  row: number;
  /** How deep a branch hangs under its parent, as a share of the disc the branch covers: the slope of the cone. */
  slope: number;
}

interface Footprint {
  /** Radius of the disc the branch and all it holds cover. */
  reach: number;
  /** How far the children hang under the branch. */
  drop: number;
  /** Height of the whole branch: a sphere around it must hold this too. */
  height: number;
  /** Where the discs of its children stand, from the middle of its own: the children are packed, not set on a ring. */
  offsets: Map<Branch, { x: number; z: number }>;
}

const RELAX_ROUNDS = 200;
/** How much of the gap between two tied discs is closed in a round, at the strongest tie. */
const PULL = 0.4;

interface Disc {
  r: number;
  x: number;
  y: number;
}

/** Draws the discs that are used together towards one another, without letting them overlap: the links between them get short, and fewer cross. */
function relaxTies(discs: Disc[], branches: readonly Branch[]): void {
  const strongest = Math.max(1e-9, ...branches.flatMap((branch) => [...branch.ties.values()]));
  for (let round = 0; round < RELAX_ROUNDS; round++) {
    for (let i = 0; i < discs.length; i++) {
      for (let j = i + 1; j < discs.length; j++) {
        const [a, b] = [discs[i], discs[j]];
        const apart = Math.hypot(b.x - a.x, b.y - a.y) || 1e-6;
        const touching = a.r + b.r;
        const tie = branches[i].ties.get(branches[j].id) ?? 0;
        const wanted = apart < touching ? apart - touching : tie > 0 ? (apart - touching) * PULL * Math.sqrt(tie / strongest) : 0;
        const [dx, dy] = [((b.x - a.x) / apart) * wanted * 0.5, ((b.y - a.y) / apart) * wanted * 0.5];
        a.x += dx;
        a.y += dy;
        b.x -= dx;
        b.y -= dy;
      }
    }
  }
}

/** Packs the discs of the children without overlap, the whole centred under the branch; the margin keeps the cones apart. */
function measure(branch: Branch, options: ConeTreeOptions, sizes: Map<Branch, Footprint>): Footprint {
  const size: Footprint = { reach: options.leaf, drop: 0, height: 0, offsets: new Map() };
  sizes.set(branch, size);
  if (branch.children.length === 0 || isColumn(branch)) return size;
  const parts = branch.children.map((child) => measure(child, options, sizes));
  const discs = parts.map((part) => ({ r: Math.max(part.reach, part.height / 2) * 1.08, x: 0, y: 0 }));
  packSiblings(discs);
  relaxTies(discs, branch.children);
  const around = packEnclose(discs);
  branch.children.forEach((child, index) => size.offsets.set(child, { x: discs[index].x - around.x, z: discs[index].y - around.y }));
  size.reach = Math.max(options.leaf, around.r);
  size.drop = Math.max(options.levelGap, size.reach * options.slope);
  size.height = size.drop + Math.max(...parts.map((part) => part.height));
  return size;
}

function settle(branch: Branch, at: Point, options: ConeTreeOptions, sizes: ReadonlyMap<Branch, Footprint>, positions: Map<string, Point>): void {
  if (branch.id !== '') positions.set(branch.id, at);
  if (isColumn(branch)) {
    branch.children.forEach((child, index) => positions.set(child.id, { ...at, y: at.y - options.levelGap / 2 - index * options.row }));
    return;
  }
  const { drop, offsets } = sizes.get(branch)!;
  for (const child of branch.children) {
    const offset = offsets.get(child)!;
    settle(child, { x: at.x + offset.x, y: at.y - drop, z: at.z + offset.z }, options, sizes, positions);
  }
}

/**
 * Hangs the tree in space as cones: a parent at the top, its children packed in a disc below it, the leaves of a branch
 * that holds nothing else in a column under it. The wider the disc of a branch, the deeper it hangs. The children come
 * in the order of their uses (see `buildTree`): the first are packed at the middle.
 */
export function coneTree(ids: readonly string[], uses: readonly TreeUse[], options: ConeTreeOptions): Map<string, Point> {
  const top = buildTree(ids, uses);
  const sizes = new Map<Branch, Footprint>();
  measure(top, options, sizes);
  const positions = new Map<string, Point>();
  settle(top, { x: 0, y: 0, z: 0 }, options, sizes, positions);
  return positions;
}

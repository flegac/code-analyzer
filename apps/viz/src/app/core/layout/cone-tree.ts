import { ancestorIds } from '../graph/detail-cut';
import type { Point } from '../cluster/cluster-bounds';

export interface ConeTreeOptions {
  /** Vertical distance between a node and its children. */
  levelGap: number;
  /** Room of a leaf: the distance two leaves of the same parent keep. */
  leaf: number;
}

interface Branch {
  id: string;
  children: Branch[];
  /** Radius of the disc the branch and everything below it covers. */
  reach: number;
  /** Radius of the ring its children stand on. */
  ring: number;
}

const TAU = Math.PI * 2;

function grow(branch: Branch, leaf: number): void {
  branch.children.forEach((child) => grow(child, leaf));
  const reaches = branch.children.map((child) => child.reach);
  if (reaches.length === 0) {
    branch.reach = leaf;
    return;
  }
  const widest = Math.max(...reaches);
  // a single child stands right below; several need a ring long enough to hold their discs side by side
  branch.ring = reaches.length === 1 ? 0 : Math.max((2 * reaches.reduce((sum, reach) => sum + reach, 0)) / TAU, widest * 1.1);
  branch.reach = branch.ring + widest;
}

function settle(branch: Branch, at: Point, level: number, options: ConeTreeOptions, positions: Map<string, Point>): void {
  positions.set(branch.id, at);
  const total = branch.children.reduce((sum, child) => sum + child.reach, 0);
  let angle = 0;
  for (const child of branch.children) {
    const share = (child.reach / total) * TAU;
    const heading = angle + share / 2;
    angle += share;
    const next = { x: at.x + branch.ring * Math.cos(heading), y: at.y - options.levelGap, z: at.z + branch.ring * Math.sin(heading) };
    settle(child, next, level + 1, options, positions);
  }
}

/**
 * Lays the tree of the folders, files and types out as cones: a parent at the top, its children on a ring below it,
 * as wide as their own branches need. The parent of a node is the nearest of its ancestors (by id) that is in `ids`.
 * Several roots stand on a ring of their own at the top.
 */
export function coneTree(ids: readonly string[], options: ConeTreeOptions): Map<string, Point> {
  const known = new Set(ids);
  const branches = new Map(ids.map((id): [string, Branch] => [id, { id, children: [], reach: 0, ring: 0 }]));
  const top: Branch = { id: '', children: [], reach: 0, ring: 0 };
  for (const id of ids) {
    const parent = ancestorIds(id).find((candidate) => known.has(candidate));
    (parent ? branches.get(parent)! : top).children.push(branches.get(id)!);
  }
  grow(top, options.leaf);
  const positions = new Map<string, Point>();
  settle(top, { x: 0, y: options.levelGap, z: 0 }, 0, options, positions);
  positions.delete('');
  return positions;
}

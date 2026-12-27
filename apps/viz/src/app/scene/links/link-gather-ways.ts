import * as THREE from 'three';
import type { GraphNode } from '../../graph/model/graph-node';
import { wallsAround } from './link-areas';
import { ORTHO_STUB } from './link-orthogonal';
import { type Rect, findPath } from './link-pathfind';
import type { GatheredWay } from './link-gathered-way';
import { type End, elbows, straighten, turning } from './link-turns';
import { type Box, type Bundles, type Gathering, type Knot, type Tree, crossings, curvedPiece, distance, leaving, ownCards, screenOf, setFlows } from './link-gather-model';

/** Draws the way of each link along its relaxed tree. */

/** What a turn of a right-angled piece costs, in node radii of length, and how many it may have. */
const TURN = 6;

const MAX_TURNS = 5;

/** Beyond this many pieces, the right-angled ones go by their simplest way: searching each costs too much. */
const MAX_SEARCHED = 600;

/**
 * The ways of the links drawn in trees, as the trees stand, in the scene, from the border of their source to that of
 * their target; null for the others. Right-angled pieces go round the cards once the trees are settled (`final`);
 * while they settle, they take their simplest way, which is quick to find.
 */
export function bundleWays(state: Bundles, final = state.cold): (GatheredWay | null)[] {
  const { links, axes, unit, orthogonal } = state;
  const ways: (GatheredWay | null)[] = links.map(() => null);
  const stub = ORTHO_STUB * unit;
  const boxes = orthogonal && final ? state.boxes : [];
  let searched = 0;
  const spans = new Map<string, number>();
  for (const tree of state.trees) {
    const { root, group } = tree;
    setFlows(tree, orthogonal);
    // each piece of the tree, from a knot to its parent, worked out once
    const pieces = new Map<Knot, { x: number; y: number }[]>();
    const pieceOf = (knot: Knot): { x: number; y: number }[] => {
      const known = pieces.get(knot);
      if (known) return known;
      const parent = knot.parent!;
      const from: End = leaving(knot, knot.parent!, orthogonal);
      // a line reaches its parent running the way the parent runs on: the lines meeting there leave it as one
      const into: End = { x: parent.x, y: parent.y, sx: -parent.flow.x, sy: -parent.flow.y };
      let way: { x: number; y: number }[];
      if (!orthogonal) {
        way = curvedPiece(state, tree, knot, from, into);
      }
      else {
        const found = final && searched++ < MAX_SEARCHED ? findPath(from, into, rectsFor(from, into, boxes, knot, tree, links, state.clearance * unit, stub), stub, TURN * unit, MAX_TURNS) : null;
        const simple = straighten(elbows(from, into, stub));
        // the way that crosses the fewest cards, then turns the least, then is the shortest: the way found round the
        // cards, or the simplest one when it does no worse (no detour for nothing)
        if (!found) way = simple;
        else {
          const round = straighten(found.xs.map((x, at) => ({ x, y: found.ys[at] })));
          const own = ownCards(tree, links, knot);
          const score = (candidate: { x: number; y: number }[]) => [crossings(candidate, state.boxes, own, tree), turning(candidate), lengthOf2(candidate)];
          const [a, b] = [score(simple), score(round)];
          const better = a[0] !== b[0] ? a[0] < b[0] : Math.abs(a[1] - b[1]) > 1e-6 ? a[1] < b[1] : a[2] <= b[2];
          way = better ? simple : round;
        }
      }
      pieces.set(knot, way);
      return way;
    };

    // the way of each link: its pieces from its own end to the root, the distances counted from the root
    const anchor = new THREE.Vector3(tree.common.x, tree.common.y, tree.common.z);
    const origin = screenOf(anchor, axes);
    // how deep in the scene each knot stands, across the screen: each end as deep as its card, the table as its own, a
    // door as the table, a junction as the mean of the ends it gathers. A tree laid out in space then stands among the
    // cards it joins, rather than flat in the plane of its table, out of the graph as soon as the view turns
    const forward = new THREE.Vector3().crossVectors(axes.right, axes.up).normalize();
    const depthOf = (node: GraphNode): number => forward.x * node.x + forward.y * node.y + forward.z * node.z;
    const rootDepth = depthOf(tree.common);
    const depths = new Map<Knot, { sum: number; count: number }>();
    for (const leaf of tree.leaves) {
      const link = links[leaf.index];
      const depth = depthOf(link.source === tree.common ? link.target : link.source);
      depths.set(leaf.knot, { sum: depth, count: 1 });
      for (let knot = leaf.knot.parent; knot && knot !== root; knot = knot.parent) {
        if (knot.moves !== 'free') continue;
        const known = depths.get(knot) ?? { sum: 0, count: 0 };
        depths.set(knot, { sum: known.sum + depth, count: known.count + 1 });
      }
    }
    const depthAt = (knot: Knot): number => {
      const known = depths.get(knot);
      return known && known.count > 0 ? known.sum / known.count : rootDepth;
    };
    /** The depth of each point of the piece from `knot` to its parent: from the one to the other, along the piece. */
    const pieceDepths = (knot: Knot, piece: readonly { x: number; y: number }[]): number[] => {
      const [from, to] = [depthAt(knot), depthAt(knot.parent!)];
      const total = lengthOf2(piece);
      let along = 0;
      return piece.map((at, index) => {
        if (index > 0) along += distance(piece[index - 1], at);
        return total > 1e-12 ? from + ((to - from) * along) / total : from;
      });
    };
    for (const leaf of tree.leaves) {
      // a link that meets no other on its way keeps the way the router finds, round the cards; one under a layer meets there
      if (leaf.knot.parent === root && !leaf.layer) continue;
      const path: Knot[] = [];
      for (let knot: Knot | null = leaf.knot; knot && knot !== root; knot = knot.parent) path.push(knot);
      if (path[path.length - 1]?.parent !== root) continue;
      const corners: { x: number; y: number }[] = [];
      const deep: number[] = [];
      const lengths: number[] = [];
      for (const knot of path) {
        const piece = pieceOf(knot);
        const depth = pieceDepths(knot, piece);
        corners.push(...(corners.length > 0 ? piece.slice(1) : piece));
        deep.push(...(deep.length > 0 ? depth.slice(1) : depth));
        lengths.push(lengthOf2(piece));
      }
      // from the root out: each piece stops this far from the common end
      const ids = path.map((knot) => `${group}\u0000${knot.id}`).reverse();
      let to = 0;
      const shared = lengths.reverse().map((length, at) => ({ id: ids[at], to: (to += length) }));
      const points = corners.map((at, index) =>
        anchor.clone().addScaledVector(axes.right, at.x - origin.x).addScaledVector(axes.up, at.y - origin.y).addScaledVector(forward, deep[index] - rootDepth),
      );
      // the corners run from the link's own end to the common end: from source to target unless the common end is the source
      if (tree.commonIsSource) points.reverse();
      ways[leaf.index] = { points, group, common: tree.commonIsSource ? 'start' : 'end', pieces: shared, span: 0 };
      spans.set(group, Math.max(spans.get(group) ?? 0, to));
    }
  }
  // the gradients of a tree are spread over its longest way, so that a piece has one colour whichever link draws it
  for (const way of ways) if (way) way.span = spans.get(way.group)!;
  return ways;
}

/** What a right-angled piece goes round: the cards near it, but neither the cards it joins nor the frames holding them. */
function rectsFor(a: End, b: End, boxes: readonly Box[], from: Knot, tree: Tree, links: readonly Gathering[], margin: number, stub: number): Rect[] {
  // the card a leaf stands on is the other end of its link
  const leaf = tree.leaves.find((candidate) => candidate.knot === from);
  const own = new Set<GraphNode>([tree.common]);
  if (leaf) {
    const link = links[leaf.index];
    own.add(link.source === tree.common ? link.target : link.source);
  }
  const pad = 12 * stub;
  const [x0, x1, y0, y1] = [Math.min(a.x, b.x) - pad, Math.max(a.x, b.x) + pad, Math.min(a.y, b.y) - pad, Math.max(a.y, b.y) + pad];
  const rects: Rect[] = [];
  const holds = (box: Box, end: End): boolean => Math.abs(end.x - box.x) <= box.halfWidth + 1e-6 && Math.abs(end.y - box.y) <= box.halfHeight + 1e-6;
  for (const box of boxes) {
    if (box.x + box.halfWidth < x0 || box.x - box.halfWidth > x1 || box.y + box.halfHeight < y0 || box.y - box.halfHeight > y1) continue;
    if (box.frame && (holds(box, a) || holds(box, b))) continue;
    // the cards it joins are in the way only where the piece would go back over them
    const extra = own.has(box.node) ? 0 : margin;
    rects.push({ x0: box.x - box.halfWidth - extra, y0: box.y - box.halfHeight - extra, x1: box.x + box.halfWidth + extra, y1: box.y + box.halfHeight + extra });
  }
  // a tree in one box goes round inside it
  if (tree.area) rects.push(...wallsAround(tree.area));
  return rects;
}

/** How long a way is, on the screen. */
const lengthOf2 = (points: readonly { x: number; y: number }[]): number => {
  let length = 0;
  for (let at = 0; at + 1 < points.length; at++) length += distance(points[at], points[at + 1]);
  return length;
};

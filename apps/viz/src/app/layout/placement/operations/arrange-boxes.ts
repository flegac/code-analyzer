/**
 * Where the boxes of a data model (its schemas) stand: moved so that the links between them are the shortest, cross
 * the fewest one another and go through the fewest other boxes.
 */

import type { Point } from '../../clusters/operations/cluster-bounds';
import type { ProjectBlock } from '../../clusters/operations/project-block';
import { crossesBox } from '../../clusters/operations/segment-box';
import type { CodeEdge } from '../../../graph/model/code-graph';

/** A box: its middle and its size. */
export interface BoxAt {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Rounds of pushing overlapping boxes apart, at most. */
const PUSH_ROUNDS = 200;
/** Rounds of moves tried on every box. */
const ROUNDS = 6;
/** What two bundles of links crossing cost, and a bundle going through a box it does not join, against a link as long as a box is wide. */
const CROSSING = 3;
const OVER_BOX = 6;

/**
 * Pushes apart every pair of boxes that overlap (`gap` kept between them), along the axis they overlap the least on,
 * until none does: they stand the same way from one another as before.
 */
export function pushApart(boxes: BoxAt[], gap: number): void {
  for (let round = 0; round < PUSH_ROUNDS; round++) {
    let moved = false;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i], boxes[j]];
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        const overX = (a.width + b.width) / 2 + gap - Math.abs(dx);
        const overY = (a.height + b.height) / 2 + gap - Math.abs(dy);
        if (overX <= 1e-9 || overY <= 1e-9) continue;
        moved = true;
        if (overX <= overY) {
          const side = Math.sign(dx) || (i < j ? 1 : -1);
          a.x -= (side * overX) / 2;
          b.x += (side * overX) / 2;
        } else {
          const side = Math.sign(dy) || (i < j ? 1 : -1);
          a.y -= (side * overY) / 2;
          b.y += (side * overY) / 2;
        }
      }
    }
    if (!moved) return;
  }
}

/** The links between two boxes, as one: where they leave each box (from its middle), and how many they are. */
interface Bundle {
  a: number;
  b: number;
  fromA: Point;
  fromB: Point;
  weight: number;
}

/**
 * The boxes of a data model (`blocks`) moved for the links between them (`edges`, between the cards placed at
 * `positionOf` in the box `blockOf` tells) to be the shortest, cross the fewest one another and go through the fewest
 * other boxes: boxes swapped, or set beside another one, then pushed apart (`gap` kept between them); a move is kept
 * only when it costs less. The links between two boxes are taken as one, from the middle of the cards they leave.
 */
export function arrangeBoxes(
  blocks: readonly ProjectBlock[],
  edges: readonly CodeEdge[],
  positionOf: (id: string) => Point | undefined,
  blockOf: (id: string) => string | null | undefined,
  gap: number,
): ProjectBlock[] {
  if (blocks.length < 2) return [...blocks];
  const index = new Map(blocks.map((block, at) => [block.id, at] as const));
  const boxes: BoxAt[] = blocks.map((block) => ({ id: block.id, x: block.center.x, y: block.center.y, width: block.width, height: block.height }));

  // the links between each two boxes: how many, and the middle of the cards they leave in each, from its middle
  const sums = new Map<string, { a: number; b: number; ax: number; ay: number; bx: number; by: number; weight: number }>();
  for (const edge of edges) {
    const [from, to] = [blockOf(edge.source), blockOf(edge.target)];
    if (!from || !to || from === to) continue;
    const [i, j] = [index.get(from), index.get(to)];
    const [p, q] = [positionOf(edge.source), positionOf(edge.target)];
    if (i === undefined || j === undefined || !p || !q) continue;
    const [a, b, pa, pb] = i < j ? [i, j, p, q] : [j, i, q, p];
    const key = `${a}\u0000${b}`;
    const sum = sums.get(key) ?? { a, b, ax: 0, ay: 0, bx: 0, by: 0, weight: 0 };
    const weight = edge.count ?? 1;
    sum.ax += (pa.x - blocks[a].center.x) * weight;
    sum.ay += (pa.y - blocks[a].center.y) * weight;
    sum.bx += (pb.x - blocks[b].center.x) * weight;
    sum.by += (pb.y - blocks[b].center.y) * weight;
    sum.weight += weight;
    sums.set(key, sum);
  }
  const bundles: Bundle[] = [...sums.values()].map((sum) => ({
    a: sum.a,
    b: sum.b,
    fromA: { x: sum.ax / sum.weight, y: sum.ay / sum.weight, z: 0 },
    fromB: { x: sum.bx / sum.weight, y: sum.by / sum.weight, z: 0 },
    weight: sum.weight,
  }));
  if (bundles.length === 0) return [...blocks];
  const sides = boxes.map((box) => Math.max(box.width, box.height)).sort((p, q) => p - q);
  const lengthUnit = Math.max(1e-9, sides[Math.floor(sides.length / 2)]);

  const cost = (at: readonly BoxAt[]): number => {
    const ends = bundles.map((bundle) => [at[bundle.a].x + bundle.fromA.x, at[bundle.a].y + bundle.fromA.y, at[bundle.b].x + bundle.fromB.x, at[bundle.b].y + bundle.fromB.y]);
    let total = 0;
    bundles.forEach((bundle, k) => {
      const [ax, ay, bx, by] = ends[k];
      total += (bundle.weight * Math.hypot(bx - ax, by - ay)) / lengthUnit;
      at.forEach((box, other) => {
        if (other === bundle.a || other === bundle.b) return;
        if (crossesBox(ax, ay, bx, by, { x: box.x, y: box.y, halfWidth: box.width / 2, halfHeight: box.height / 2 }, 0)) total += OVER_BOX * bundle.weight;
      });
      for (let l = k + 1; l < bundles.length; l++) {
        const other = bundles[l];
        if (other.a === bundle.a || other.a === bundle.b || other.b === bundle.a || other.b === bundle.b) continue;
        if (segmentsCross(ends[k], ends[l])) total += CROSSING * Math.sqrt(bundle.weight * other.weight);
      }
    });
    return total;
  };

  let best = boxes.map((box) => ({ ...box }));
  let bestCost = cost(best);
  const tryMove = (moved: BoxAt[]): void => {
    pushApart(moved, gap);
    const value = cost(moved);
    if (value < bestCost - 1e-9) [best, bestCost] = [moved, value];
  };
  for (let round = 0; round < ROUNDS; round++) {
    const before = bestCost;
    for (let i = 0; i < best.length; i++) {
      for (let j = 0; j < best.length; j++) {
        if (i === j) continue;
        // swapped
        if (i < j) {
          const swapped = best.map((box) => ({ ...box }));
          [swapped[i].x, swapped[i].y, swapped[j].x, swapped[j].y] = [best[j].x, best[j].y, best[i].x, best[i].y];
          tryMove(swapped);
        }
        // beside the other one, on each of its sides
        for (const [sx, sy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const beside = best.map((box) => ({ ...box }));
          const [box, next] = [beside[i], beside[j]];
          box.x = next.x + sx * ((box.width + next.width) / 2 + gap);
          box.y = next.y + sy * ((box.height + next.height) / 2 + gap);
          tryMove(beside);
        }
      }
    }
    if (bestCost >= before - 1e-9) break;
  }
  return blocks.map((block, at) => ({ ...block, center: { x: best[at].x, y: best[at].y, z: block.center.z } }));
}

/**
 * What the links between the boxes cost as drawn (`edges`, between the cards at `positionOf` in the boxes `blockOf`
 * tells): their length, in widths of a box (the median side of `blocks`), and `CROSSING` for each two that cross.
 */
export function linksCost(
  blocks: readonly ProjectBlock[],
  edges: readonly CodeEdge[],
  positionOf: (id: string) => Point | undefined,
  blockOf: (id: string) => string | null | undefined,
): number {
  const sides = blocks.map((block) => Math.max(block.width, block.height)).sort((p, q) => p - q);
  const lengthUnit = Math.max(1e-9, sides[Math.floor(sides.length / 2)] ?? 1);
  const segments: { ends: number[]; source: string; target: string; weight: number }[] = [];
  for (const edge of edges) {
    const [from, to] = [blockOf(edge.source), blockOf(edge.target)];
    const [p, q] = [positionOf(edge.source), positionOf(edge.target)];
    if (!from || !to || from === to || !p || !q) continue;
    segments.push({ ends: [p.x, p.y, q.x, q.y], source: edge.source, target: edge.target, weight: edge.count ?? 1 });
  }
  let total = 0;
  segments.forEach((segment, k) => {
    total += (segment.weight * Math.hypot(segment.ends[2] - segment.ends[0], segment.ends[3] - segment.ends[1])) / lengthUnit;
    for (const other of segments.slice(k + 1)) {
      if (other.source === segment.source || other.source === segment.target || other.target === segment.source || other.target === segment.target) continue;
      if (segmentsCross(segment.ends, other.ends)) total += CROSSING * Math.sqrt(segment.weight * other.weight);
    }
  });
  return total;
}

/** Whether two segments (`[ax, ay, bx, by]`) cross, away from their ends. */
function segmentsCross(p: readonly number[], q: readonly number[]): boolean {
  const side = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
  return side(p[0], p[1], p[2], p[3], q[0], q[1]) * side(p[0], p[1], p[2], p[3], q[2], q[3]) < 0 && side(q[0], q[1], q[2], q[3], p[0], p[1]) * side(q[0], q[1], q[2], q[3], p[2], p[3]) < 0;
}

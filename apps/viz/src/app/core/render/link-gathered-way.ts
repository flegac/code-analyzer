import * as THREE from 'three';


/** The way of a link through its tree, and the points it is drawn through. */

/**
 * The way of a link drawn in a tree, from the border of its source to that of its target, and what it shares: the
 * pieces of the tree it runs along, from the common end (the table every link of the tree reaches) out to its own end.
 * The pieces nearest the common end are those it shares with the most links: each is drawn once, by the first link
 * that runs along it.
 */
export interface GatheredWay {
  points: THREE.Vector3[];
  /** The tree: one table, one side of it, one relation. */
  group: string;
  /** Which end of the way is the common one: its start (the source) or its end (the target). */
  common: 'start' | 'end';
  /** The pieces of the tree it runs along, from the common end out, each with how far from the common end it stops. */
  pieces: { id: string; to: number }[];
  /** How long the longest way of the tree is: the gradients of the tree are spread over it, from the common end. */
  span: number;
}

/** How long a way is, in the scene. */
const lengthOf = (points: readonly THREE.Vector3[]): number => {
  let length = 0;
  for (let at = 0; at + 1 < points.length; at++) length += points[at].distanceTo(points[at + 1]);
  return length;
};

/** The point `t` of the way along `points` (0 at the first, 1 at the last), by length. */
export function alongPolyline(points: readonly THREE.Vector3[], t: number, into: THREE.Vector3): THREE.Vector3 {
  let left = Math.max(0, Math.min(1, t)) * lengthOf(points);
  for (let at = 0; at + 1 < points.length; at++) {
    const length = points[at].distanceTo(points[at + 1]);
    if (left <= length || at + 2 === points.length) return into.lerpVectors(points[at], points[at + 1], length > 1e-12 ? Math.min(1, left / length) : 0);
    left -= length;
  }
  return into.copy(points[0]);
}

/**
 * How far from the common end the drawing of a link starts: the pieces of its tree already drawn by the links before it
 * (`drawn`), which are those nearest the common end. Adds its own pieces to `drawn`.
 */
export function drawnUpTo(way: GatheredWay, drawn: Set<string>): number {
  let cut = 0;
  for (const piece of way.pieces) {
    if (!drawn.has(piece.id)) break;
    cut = piece.to;
  }
  for (const piece of way.pieces) drawn.add(piece.id);
  return cut;
}

/**
 * Where a link of a tree puts the point `progress` of the way along its drawing (0 at its source, 1 at its target): at
 * the distance from the common end that the same progress has on the longest way of its tree. The colour of a point of
 * the drawing follows its progress: placed so, the points of a piece stand at one place and take one colour, whichever
 * link draws it. The part of the way nearer the common end than `cut`, drawn by another link, is gathered on the point
 * at `cut`, so that each piece is drawn once.
 */
export function gatheredPoint(way: GatheredWay, progress: number, cut: number, into: THREE.Vector3): THREE.Vector3 {
  const length = lengthOf(way.points);
  if (length < 1e-12) return into.copy(way.points[0]);
  const fromCommon = (way.common === 'end' ? 1 - progress : progress) * way.span;
  const kept = Math.min(length, Math.max(fromCommon, cut));
  return alongPolyline(way.points, way.common === 'end' ? 1 - kept / length : kept / length, into);
}

/**
 * The points a link of a tree is drawn through, from its source to its target, and where each stands in its gradient
 * (`progress`, 0 at the source end of the longest way of its tree, 1 at its target end): the points of its way, dense
 * where it turns, from `cut` (the part nearer the common end being drawn by another link) to its own end; at most
 * `budget` + 1 of them, taken evenly among them when there are more.
 */
export function treeVertices(way: GatheredWay, cut: number, budget: number): { points: THREE.Vector3[]; progress: number[] } {
  const { points } = way;
  // how far from the common end each point stands
  const along = points.map(() => 0);
  const fromStart = way.common === 'start';
  for (let at = 1; at < points.length; at++) {
    const [index, previous] = fromStart ? [at, at - 1] : [points.length - 1 - at, points.length - at];
    along[index] = along[previous] + points[index].distanceTo(points[previous]);
  }
  const kept: { point: THREE.Vector3; d: number }[] = [];
  for (let at = 0; at < points.length; at++) {
    if (along[at] >= cut - 1e-9) kept.push({ point: points[at], d: along[at] });
  }
  // the point where the drawing starts, on the piece that crosses `cut`
  if (cut > 1e-9) {
    for (let at = 0; at + 1 < points.length; at++) {
      const [a, b] = [along[at], along[at + 1]];
      if ((a - cut) * (b - cut) < 0) {
        const point = points[at].clone().lerp(points[at + 1], (cut - a) / (b - a));
        const place = fromStart ? 0 : kept.length;
        kept.splice(place, 0, { point, d: cut });
        break;
      }
    }
  }
  let chosen = kept;
  if (kept.length - 1 > budget) chosen = Array.from({ length: budget + 1 }, (_, k) => kept[Math.round((k * (kept.length - 1)) / budget)]);
  const span = Math.max(way.span, 1e-9);
  return { points: chosen.map(({ point }) => point), progress: chosen.map(({ d }) => (fromStart ? d / span : 1 - d / span)) };
}

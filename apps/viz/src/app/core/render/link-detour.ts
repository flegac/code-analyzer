import { Heap } from '../../shared/util/heap';
import { crossesBox } from '../../layout/clusters/operations/segment-box';

/**
 * The way of a curved link round what is in its way, worked out as a path finder would: the shortest way between its
 * ends that goes round the cards and the clusters (`shortestWay`), its corners then rounded into arcs (`roundCorners`),
 * so that the link turns only where something is in its way, as little as it must, and never breaks.
 *
 * The points a shortest way can turn at are the corners of what is in its way, grown by the room kept round it: from
 * corner to corner in sight of each other (a visibility graph), the shortest way is found with A*. It has as many turns
 * as the way round needs, and no more: a control point where the link must turn, none elsewhere.
 */

/** Something in the way, on the screen: a box round its middle. */
export interface Blocker {
  x: number;
  y: number;
  halfWidth: number;
  halfHeight: number;
}

interface Point {
  x: number;
  y: number;
}

/** The most blockers a way is found round, the nearest to its straight line: beyond, the search would cost too much. */
const MOST_BLOCKERS = 40;
/** How far past a corner a way turns, as a share of the room: on the corner, the line would graze the border. */
const PAST = 1e-3;

/**
 * The shortest way from `from` to `to` that crosses none of `blockers` grown by `room`, as the points it turns at, its
 * ends included. `fromWay` and `toWay`, when given, are the ways out of the cards it leaves and reaches (unit vectors):
 * it runs `stub` straight out of them first. Null when there is none.
 */
export function shortestWay(
  from: Point,
  to: Point,
  blockers: readonly Blocker[],
  room: number,
  stub: number,
  fromWay?: Point | null,
  toWay?: Point | null,
): Point[] | null {
  // out of the cards first, across their sides
  const start = fromWay ? { x: from.x + fromWay.x * stub, y: from.y + fromWay.y * stub } : from;
  const end = toWay ? { x: to.x + toWay.x * stub, y: to.y + toWay.y * stub } : to;
  const grown = (blocker: Blocker, extra = 0): Blocker => ({ x: blocker.x, y: blocker.y, halfWidth: blocker.halfWidth + room + extra, halfHeight: blocker.halfHeight + room + extra });
  const inside = (box: Blocker, at: Point): boolean => Math.abs(at.x - box.x) < box.halfWidth && Math.abs(at.y - box.y) < box.halfHeight;
  // the blockers the way may meet: not those its ends stand in (they leave them anyway), the nearest to its line first
  const nearest = (blocker: Blocker): number => {
    const [dx, dy] = [end.x - start.x, end.y - start.y];
    const length2 = dx * dx + dy * dy;
    const t = length2 > 1e-12 ? Math.max(0, Math.min(1, ((blocker.x - start.x) * dx + (blocker.y - start.y) * dy) / length2)) : 0;
    return Math.hypot(blocker.x - (start.x + dx * t), blocker.y - (start.y + dy * t)) - Math.max(blocker.halfWidth, blocker.halfHeight);
  };
  const boxes = blockers
    .map((blocker) => grown(blocker))
    .filter((box) => !inside(box, start) && !inside(box, end))
    .sort((a, b) => nearest(a) - nearest(b))
    .slice(0, MOST_BLOCKERS);
  const past = PAST * Math.max(room, 1e-6);
  /** Whether the piece from `a` to `b` crosses `box`, its border aside (the corners stand just past it). */
  const hits = (box: Blocker, a: Point, b: Point): boolean => crossesBox(a.x, a.y, b.x, b.y, box, -past);
  const ends = (way: Point[]): Point[] => [...(fromWay ? [from] : []), ...way, ...(toWay ? [to] : [])];
  // the way is found round the blockers it meets only, few: first those on the straight way, then those the way found
  // meets, until it meets none (the search costs as the square of the corners, and most blockers are never met)
  const active = new Set(boxes.filter((box) => hits(box, start, end)));
  if (active.size === 0) return ends([start, end]);
  for (let round = 0; round < ROUNDS; round++) {
    const way = searchRound([...active], boxes, start, end, past, inside, hits);
    if (!way) return null;
    const met = boxes.filter((box) => !active.has(box) && way.slice(1).some((at, step) => hits(box, way[step], at)));
    if (met.length === 0) return ends(way);
    for (const box of met) active.add(box);
  }
  return null;
}

/** How many times the way is looked for again, round the blockers it met the time before. */
const ROUNDS = 6;

/**
 * The shortest way from `start` to `end` round `active` (A* through their corners in sight of each other), its corners
 * clear of every one of `boxes`; null when there is none.
 */
function searchRound(
  active: readonly Blocker[],
  boxes: readonly Blocker[],
  start: Point,
  end: Point,
  past: number,
  inside: (box: Blocker, at: Point) => boolean,
  hits: (box: Blocker, a: Point, b: Point) => boolean,
): Point[] | null {
  const clear = (a: Point, b: Point): boolean => active.every((box) => !hits(box, a, b));
  // the corners of the blockers, just past them, but those inside another
  const corners: Point[] = [];
  for (const box of active) {
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const corner = { x: box.x + sx * (box.halfWidth + 2 * past), y: box.y + sy * (box.halfHeight + 2 * past) };
      if (!boxes.some((other) => inside(other, corner))) corners.push(corner);
    }
  }
  const nodes = [start, ...corners, end];
  const last = nodes.length - 1;
  // A*: the way so far, and the straight way left as a guess that never overestimates
  const cost = new Float64Array(nodes.length).fill(Infinity);
  const came = new Int32Array(nodes.length).fill(-1);
  const done = new Uint8Array(nodes.length);
  const left = (index: number): number => Math.hypot(nodes[index].x - end.x, nodes[index].y - end.y);
  const heap = new Heap<{ guess: number; at: number }>((p, q) => p.guess < q.guess);
  cost[0] = 0;
  heap.push({ guess: left(0), at: 0 });
  while (heap.size > 0) {
    const { at } = heap.pop()!;
    if (done[at]) continue;
    done[at] = 1;
    if (at === last) break;
    for (let next = 1; next < nodes.length; next++) {
      if (done[next]) continue;
      const step = Math.hypot(nodes[next].x - nodes[at].x, nodes[next].y - nodes[at].y);
      if (cost[at] + step >= cost[next] || !clear(nodes[at], nodes[next])) continue;
      cost[next] = cost[at] + step;
      came[next] = at;
      heap.push({ guess: cost[next] + left(next), at: next });
    }
  }
  if (!done[last]) return null;
  const way: Point[] = [];
  for (let at = last; at !== -1; at = came[at]) way.push(nodes[at]);
  return way.reverse();
}

/** How far an arc turns between two of its points. */
const ARC_STEP = Math.PI / 16;

/**
 * The way through `points` with each corner rounded into an arc of a circle touching the two pieces it joins: the
 * heading never breaks. An arc is at most `radius` wide, takes at most half of each piece (all of the first and the
 * last, which leave and reach the cards straight, are kept whole but their half), and cuts its corner by at most
 * `room`: a corner standing `room` off something, its arc never reaches it.
 */
export function roundCorners(points: readonly Point[], radius: number, room: number): Point[] {
  if (points.length < 3) return points.map((point) => ({ ...point }));
  const rounded: Point[] = [{ ...points[0] }];
  // how much of each piece the arcs at its two ends may take: half of it
  for (let at = 1; at + 1 < points.length; at++) {
    const [before, corner, after] = [points[at - 1], points[at], points[at + 1]];
    const [inLength, outLength] = [Math.hypot(corner.x - before.x, corner.y - before.y), Math.hypot(after.x - corner.x, after.y - corner.y)];
    if (inLength < 1e-9 || outLength < 1e-9) continue;
    const back = { x: (before.x - corner.x) / inLength, y: (before.y - corner.y) / inLength };
    const on = { x: (after.x - corner.x) / outLength, y: (after.y - corner.y) / outLength };
    // the angle the two pieces make at the corner: half of it, between each and the line to the centre of the arc
    const opening = Math.acos(Math.max(-1, Math.min(1, back.x * on.x + back.y * on.y)));
    const half = opening / 2;
    if (Math.PI - opening < 1e-3) {
      rounded.push({ ...corner });
      continue;
    }
    // as wide as allowed, as long as the arc takes no more than half of each piece and cuts the corner by at most `room`
    const cut = 1 / Math.sin(half) - 1;
    const most = Math.min(radius, (0.5 * Math.min(inLength, outLength)) * Math.tan(half), cut > 1e-9 ? room / cut : radius);
    const touch = most / Math.tan(half);
    const [from, to] = [{ x: corner.x + back.x * touch, y: corner.y + back.y * touch }, { x: corner.x + on.x * touch, y: corner.y + on.y * touch }];
    // the centre of the arc, on the bisector of the corner
    const bisector = { x: back.x + on.x, y: back.y + on.y };
    const length = Math.hypot(bisector.x, bisector.y);
    const centre = { x: corner.x + (bisector.x / length) * (most / Math.sin(half)), y: corner.y + (bisector.y / length) * (most / Math.sin(half)) };
    const [a0, a1] = [Math.atan2(from.y - centre.y, from.x - centre.x), Math.atan2(to.y - centre.y, to.x - centre.x)];
    let sweep = a1 - a0;
    while (sweep > Math.PI) sweep -= 2 * Math.PI;
    while (sweep < -Math.PI) sweep += 2 * Math.PI;
    const steps = Math.max(1, Math.ceil(Math.abs(sweep) / ARC_STEP));
    for (let step = 0; step <= steps; step++) {
      const angle = a0 + (sweep * step) / steps;
      rounded.push({ x: centre.x + most * Math.cos(angle), y: centre.y + most * Math.sin(angle) });
    }
  }
  rounded.push({ ...points[points.length - 1] });
  return rounded;
}

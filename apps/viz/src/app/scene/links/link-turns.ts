import { oneWay } from './link-span';

/** The shapes of the pieces of a link on the screen: smooth turns, arcs and lines, right angles. */

/** Points each piece of a curved tree is cut into. */
const SAMPLES = 16;

/** Where a way leaves or reaches something: a point along the axes of the screen and the way out (±1 on one axis). */
export interface End {
  x: number;
  y: number;
  sx: number;
  sy: number;
}

/** A curve from `a` to `b`, leaving `a` across its way out and reaching `b` against its way out, its handles `reach` long, cut into `SAMPLES` pieces. */
export function curve(a: End, b: End, reach: number, keep: { start?: boolean; end?: boolean } = {}, endReach = reach): { x: number; y: number }[] {
  const handle = Math.max(1e-6, reach);
  // turning one way only: a curve that would make an S runs straight, or bends once
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const [hx, hy] = [(b.x - a.x) / length, (b.y - a.y) / length];
  // the way through a junction or a door is that of every line meeting there: it is kept, or the lines would break there
  const [alignA, alignB] = oneWay(a.x, a.y, b.x, b.y, a.sx, a.sy, b.sx, b.sy).map((align, at) => align && !(at === 0 ? keep.start : keep.end));
  const [ux, uy] = alignA ? [hx, hy] : [a.sx, a.sy];
  const [vx, vy] = alignB ? [-hx, -hy] : [b.sx, b.sy];
  // a turn at each end, tight, and a straight line between them: the shortest way that never breaks
  const turns = arcsAndLine(a, { x: ux, y: uy }, b, { x: -vx, y: -vy }, handle * TURN_RADIUS, Math.max(1e-6, endReach) * TURN_RADIUS);
  if (turns) return turns;
  // the ends too near for such turns: one smooth curve
  const [p1x, p1y, p2x, p2y] = [a.x + ux * handle, a.y + uy * handle, b.x + vx * handle, b.y + vy * handle];
  const points: { x: number; y: number }[] = [];
  for (let step = 0; step <= SAMPLES; step++) {
    const t = step / SAMPLES;
    const u = 1 - t;
    const [w0, w1, w2, w3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    points.push({ x: w0 * a.x + w1 * p1x + w2 * p2x + w3 * b.x, y: w0 * a.y + w1 * p1y + w2 * p2y + w3 * b.y });
  }
  return points;
}

/** How tight the turns of a piece are: their radius, as a share of its handles. */
export const TURN_RADIUS = 0.5;

/** How far an arc turns between two of its points. */
const ARC_STEP = Math.PI / 16;

/** Beyond this much turning in all, a way of arcs and a line is a loop: the smooth curve is drawn instead. */
const MOST_TURNING = 1.2 * Math.PI;

/**
 * The shortest way from `a`, heading `from`, to `b`, heading `to` on reaching it, made of an arc of a circle of `radius`,
 * a straight line, and another arc: it turns only where it must, tightly, and runs straight in between, its heading never
 * breaking. Null when no such way turns less than `MOST_TURNING` (the ends too near for the turns).
 */
export function arcsAndLine(a: { x: number; y: number }, from: { x: number; y: number }, b: { x: number; y: number }, to: { x: number; y: number }, radius: number, endRadius = radius): { x: number; y: number }[] | null {
  const best = shortestTurns(a, from, b, to, radius, endRadius);
  if (!best) return null;
  const points: { x: number; y: number }[] = [];
  const push = (at: { x: number; y: number }): void => {
    const last = points[points.length - 1];
    if (!last || Math.hypot(at.x - last.x, at.y - last.y) > 1e-9) points.push(at);
  };
  // along an arc round `c`, turning `side`, from heading `h` on by `arc`
  const along = (c: { x: number; y: number }, side: number, h: number, arc: number, r: number): void => {
    const steps = Math.max(1, Math.ceil(arc / ARC_STEP));
    for (let step = 0; step <= steps; step++) {
      const at = h + (side * arc * step) / steps;
      push({ x: c.x + side * r * Math.sin(at), y: c.y - side * r * Math.cos(at) });
    }
  };
  push(a);
  along(best.c1, best.s1, best.ha, best.arc1, best.r1);
  along(best.c2, best.s2, best.ht, best.arc2, best.r2);
  push(b);
  return points;
}

/** How long the way of `arcsAndLine` is, and how much it turns (in radians); null when there is none. */
export function wayLength(a: { x: number; y: number }, from: { x: number; y: number }, b: { x: number; y: number }, to: { x: number; y: number }, radius: number): { length: number; turning: number } | null {
  const best = shortestTurns(a, from, b, to, radius);
  return best && { length: best.length, turning: best.turning };
}

interface Turns {
  r1: number;
  r2: number;
  ha: number;
  length: number;
  turning: number;
  c1: { x: number; y: number };
  s1: number;
  c2: { x: number; y: number };
  s2: number;
  ht: number;
  arc1: number;
  arc2: number;
}

/** The turns and the line of `arcsAndLine`: of the four ways (each turn to the left or the right), the shortest. */
function shortestTurns(a: { x: number; y: number }, from: { x: number; y: number }, b: { x: number; y: number }, to: { x: number; y: number }, radius: number, endRadius = radius): Turns | null {
  const [r1, r2] = [Math.max(radius, 1e-6), Math.max(endRadius, 1e-6)];
  const heading = (v: { x: number; y: number }): number => Math.atan2(v.y, v.x);
  // an end with no way of its own (a plain node, not a card: it may be left and reached any way) is left, or reached,
  // straight towards the other end: never round some way picked at random
  const chord = { x: b.x - a.x, y: b.y - a.y };
  const free = (v: { x: number; y: number }): boolean => Math.hypot(v.x, v.y) < 1e-9;
  const [ha, hb] = [heading(free(from) ? chord : from), heading(free(to) ? chord : to)];
  const ccw = (angle: number): number => {
    const turn = ((angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    return turn > 2 * Math.PI - 1e-9 ? 0 : turn;
  };
  // the centre of a turn at a point heading `h`: on its left (turning left, +1) or its right (-1)
  const centre = (p: { x: number; y: number }, h: number, side: number, r: number) => ({ x: p.x - side * r * Math.sin(h), y: p.y + side * r * Math.cos(h) });
  let best: Turns | null = null;
  for (const s1 of [1, -1]) {
    for (const s2 of [1, -1]) {
      const [c1, c2] = [centre(a, ha, s1, r1), centre(b, hb, s2, r2)];
      const [dx, dy] = [c2.x - c1.x, c2.y - c1.y];
      const d = Math.hypot(dx, dy);
      const e = heading({ x: dx, y: dy });
      // the line touching both circles, on the side each turn takes: its heading is that from one centre to the other,
      // tilted by how far the circles reach across it
      const across = s1 * r1 - s2 * r2;
      if (d < 1e-9 ? Math.abs(across) > 1e-9 : Math.abs(across) > d) continue;
      const ht = d > 1e-9 ? e + Math.asin(across / d) : ha;
      const [arc1, arc2] = [ccw(s1 * (ht - ha)), ccw(s2 * (hb - ht))];
      // the straight line between the points where it leaves the first circle and meets the second
      const p1 = { x: c1.x + s1 * r1 * Math.sin(ht), y: c1.y - s1 * r1 * Math.cos(ht) };
      const p2 = { x: c2.x + s2 * r2 * Math.sin(ht), y: c2.y - s2 * r2 * Math.cos(ht) };
      // the line must run forwards, from the first turn to the second
      if ((p2.x - p1.x) * Math.cos(ht) + (p2.y - p1.y) * Math.sin(ht) < -1e-6) continue;
      const length = r1 * arc1 + r2 * arc2 + Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (!best || length < best.length) best = { r1, r2, ha, length, turning: arc1 + arc2, c1, s1, c2, s2, ht, arc1, arc2 };
    }
  }
  return best && best.turning <= MOST_TURNING ? best : null;
}

/** The simplest right-angled way from `a` to `b`: out of the first a stub, across, and into the second a stub. */
export function elbows(a: End, b: End, stub: number): { x: number; y: number }[] {
  const [outX, outY] = [a.x + a.sx * stub, a.y + a.sy * stub];
  const [inX, inY] = [b.x + b.sx * stub, b.y + b.sy * stub];
  // leaving across a top or a bottom, the way turns on a horizontal line; across a side, on a vertical one
  const middle = a.sx === 0 ? { x: outX, y: inY } : { x: inX, y: outY };
  return straighten([a, { x: outX, y: outY }, middle, { x: inX, y: inY }, b]);
}

/** The points of a way with the repeated ones and those in the middle of a straight run dropped. */
export function straighten(points: readonly { x: number; y: number }[]): { x: number; y: number }[] {
  const kept: { x: number; y: number }[] = [];
  for (const end of points) {
    const last = kept[kept.length - 1];
    if (last && Math.abs(last.x - end.x) < 1e-6 && Math.abs(last.y - end.y) < 1e-6) continue;
    const before = kept[kept.length - 2];
    if (before && last && ((Math.abs(before.x - last.x) < 1e-6 && Math.abs(last.x - end.x) < 1e-6) || (Math.abs(before.y - last.y) < 1e-6 && Math.abs(last.y - end.y) < 1e-6))) kept.pop();
    kept.push({ x: end.x, y: end.y });
  }
  return kept;
}

/** How much a way turns, all along it: the sum of the angles between its pieces. */
export function turning(points: readonly { x: number; y: number }[]): number {
  let total = 0;
  for (let at = 1; at + 1 < points.length; at++) {
    const [ux, uy] = [points[at].x - points[at - 1].x, points[at].y - points[at - 1].y];
    const [vx, vy] = [points[at + 1].x - points[at].x, points[at + 1].y - points[at].y];
    if (Math.hypot(ux, uy) < 1e-9 || Math.hypot(vx, vy) < 1e-9) continue;
    total += Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
  }
  return total;
}

import type { Point } from '../../clusters/operations/cluster-bounds';
import type { Disc } from './untangle';

/** How far, as a share of its radius, the cards of a circle may stand from where a turn of it puts them, to take it back. */
const TOLERANCE = 0.05;

interface Fit {
  x: number;
  y: number;
  cos: number;
  sin: number;
  mirror: boolean;
  error: number;
}

/**
 * The turn (and mirror) of a circle, and its middle, that bring its cards the nearest to `seen`, where they were seen
 * last (a least squares fit of the two sets of points); null when some card of the circle was not seen.
 */
function fitOf(disc: Disc, seen: ReadonlyMap<string, Point>): Fit | null {
  const pairs: [Point, Point][] = [];
  for (const [id, offset] of disc.offsets) {
    const at = seen.get(id);
    if (!at || !Number.isFinite(at.x + at.y)) return null;
    pairs.push([offset, at]);
  }
  if (pairs.length === 0) return null;
  const mean = (pick: (pair: [Point, Point]) => { x: number; y: number }) => {
    const sum = pairs.reduce((total, pair) => ({ x: total.x + pick(pair).x, y: total.y + pick(pair).y }), { x: 0, y: 0 });
    return { x: sum.x / pairs.length, y: sum.y / pairs.length };
  };
  let best: Fit | null = null;
  for (const mirror of [false, true]) {
    const flip = (point: Point) => ({ x: point.x, y: mirror ? -point.y : point.y });
    const from = mean(([offset]) => flip(offset));
    const to = mean(([, at]) => at);
    let [dot, cross] = [0, 0];
    for (const [offset, at] of pairs) {
      const a = flip(offset);
      const [ax, ay, bx, by] = [a.x - from.x, a.y - from.y, at.x - to.x, at.y - to.y];
      dot += ax * bx + ay * by;
      cross += ax * by - ay * bx;
    }
    const angle = pairs.length > 1 ? Math.atan2(cross, dot) : 0;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    // the middle: where the mean of the cards, turned, lands on the mean of where they were seen
    const x = to.x - (cos * from.x - sin * from.y);
    const y = to.y - (sin * from.x + cos * from.y);
    let error = 0;
    for (const [offset, at] of pairs) {
      const a = flip(offset);
      error = Math.max(error, Math.hypot(x + cos * a.x - sin * a.y - at.x, y + sin * a.x + cos * a.y - at.y));
    }
    if (!best || error < best.error - 1e-9) best = { x, y, cos, sin, mirror, error };
  }
  return best;
}

/**
 * Puts the circles back where a placement seen before had them (`seen`, where each card stood), when that placement
 * is still one of them: the same cards, at the same distances, only turned or mirrored. A circle that changed (a card
 * more, other sizes) stays where it was worked out, moved along with the others; the caller then pushes apart those
 * that overlap. Returns how many circles were taken back.
 */
export function seedDiscs(discs: Disc[], seen: ReadonlyMap<string, Point>): number {
  const fits = discs.map((disc) => {
    const fit = fitOf(disc, seen);
    return fit && fit.error <= TOLERANCE * Math.max(disc.radius, 1e-9) + 1e-6 ? fit : null;
  });
  const taken = fits.filter((fit) => fit !== null).length;
  if (taken === 0) return 0;
  // the circles worked out anew follow those taken back: the placement seen may stand elsewhere in the plane
  let [dx, dy] = [0, 0];
  discs.forEach((disc, index) => {
    const fit = fits[index];
    if (!fit) return;
    dx += fit.x - disc.x;
    dy += fit.y - disc.y;
  });
  [dx, dy] = [dx / taken, dy / taken];
  discs.forEach((disc, index) => {
    const fit = fits[index];
    if (!fit) {
      disc.x += dx;
      disc.y += dy;
      return;
    }
    disc.x = fit.x;
    disc.y = fit.y;
    const { cos, sin, mirror } = fit;
    // turned exactly, not moved to the points seen: the circle holds its cards as it did
    disc.offsets = new Map(
      [...disc.offsets].map(([id, offset]) => {
        const oy = mirror ? -offset.y : offset.y;
        return [id, { x: cos * offset.x - sin * oy, y: sin * offset.x + cos * oy, z: 0 }] as const;
      }),
    );
  });
  return taken;
}

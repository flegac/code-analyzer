export interface Vec {
  x: number;
  y: number;
  z: number;
}

/**
 * A smooth curve from `from` to `to` pulled towards `bends` (the middle of the clusters the link goes through, from the
 * user's own up to the common one and down to the used one's). `tension` is how far the curve is pulled: 0 leaves it a
 * straight line, 1 makes it go through the bends. Links that go through the same clusters end up running side by side, so
 * that a crowd of links reads as a few bundles. Returns `segments + 1` points, the first and last being the ends.
 */
export function bundledCurve(from: Vec, to: Vec, bends: readonly Vec[], tension: number, segments: number): Vec[] {
  if (bends.length === 0 || tension <= 0 || segments <= 1) return [from, to];
  const control: Vec[] = [from];
  bends.forEach((bend, index) => {
    const along = (index + 1) / (bends.length + 1);
    // the same point on the straight line from one end to the other: the curve leans from it towards the bend
    control.push({
      x: lerp(from.x + (to.x - from.x) * along, bend.x, tension),
      y: lerp(from.y + (to.y - from.y) * along, bend.y, tension),
      z: lerp(from.z + (to.z - from.z) * along, bend.z, tension),
    });
  });
  control.push(to);
  return sample(control, segments);
}

const lerp = (a: number, b: number, share: number): number => a + (b - a) * share;

/**
 * Uniform cubic B-spline whose control polygon is `points`, the ends repeated so that the curve starts and ends on
 * them. Smooth all along (no corner where two pieces meet) and kept inside the polygon: the control points pull the
 * curve without being on it, like the handles of a Bézier curve.
 */
function sample(points: readonly Vec[], segments: number): Vec[] {
  const first = points[0];
  const last = points[points.length - 1];
  const polygon = [first, first, ...points, last, last];
  const pieces = polygon.length - 3;
  const out: Vec[] = [];
  for (let step = 0; step <= segments; step++) {
    const position = (step / segments) * pieces;
    const piece = Math.min(pieces - 1, Math.floor(position));
    const t = position - piece;
    const [p0, p1, p2, p3] = [polygon[piece], polygon[piece + 1], polygon[piece + 2], polygon[piece + 3]];
    out.push({ x: basis(p0.x, p1.x, p2.x, p3.x, t), y: basis(p0.y, p1.y, p2.y, p3.y, t), z: basis(p0.z, p1.z, p2.z, p3.z, t) });
  }
  return out;
}

function basis(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    ((1 - t) ** 3 * p0 + (3 * t3 - 6 * t2 + 4) * p1 + (-3 * t3 + 3 * t2 + 3 * t + 1) * p2 + t3 * p3) / 6
  );
}

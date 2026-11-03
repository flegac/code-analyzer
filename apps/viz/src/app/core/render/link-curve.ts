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

/** Catmull-Rom spline through the points, `segments` pieces of it in all. */
function sample(points: readonly Vec[], segments: number): Vec[] {
  const spans = points.length - 1;
  const out: Vec[] = [];
  for (let step = 0; step <= segments; step++) {
    const position = (step / segments) * spans;
    const span = Math.min(spans - 1, Math.floor(position));
    const t = position - span;
    const p0 = points[Math.max(0, span - 1)];
    const p1 = points[span];
    const p2 = points[span + 1];
    const p3 = points[Math.min(points.length - 1, span + 2)];
    out.push({ x: catmull(p0.x, p1.x, p2.x, p3.x, t), y: catmull(p0.y, p1.y, p2.y, p3.y, t), z: catmull(p0.z, p1.z, p2.z, p3.z, t) });
  }
  return out;
}

function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

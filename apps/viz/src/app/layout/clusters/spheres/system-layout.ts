import type { Point } from '../operations/cluster-bounds';

export interface Disc {
  id: string;
  /** Outer radius of the system of spheres standing there. */
  radius: number;
}

export interface OnSphere {
  centers: Map<string, Point>;
  /** Radius of the sphere the centres lie on. */
  radius: number;
}

const ITERATIONS = 240;
const SETTLING = 60;
const PULL = 0.04;
const GROWTH = 1.12;
const MAX_GROWTHS = 12;
/** Share of the global sphere the systems may cover before it is made bigger. */
const COVERAGE = 0.45;
/** More systems than this are relaxed in fewer rounds. */
const CROWD = 120;

/** `count` points spread evenly over the unit sphere (the Fibonacci lattice). */
export function fibonacciSphere(count: number): Point[] {
  const golden = Math.PI * (3 - Math.sqrt(5));
  return Array.from({ length: count }, (_, index) => {
    const y = count === 1 ? 0 : 1 - (2 * index) / (count - 1);
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const angle = golden * index;
    return { x: Math.cos(angle) * ring, y, z: Math.sin(angle) * ring };
  });
}

/**
 * Puts the systems of spheres on a global sphere so that they use the space evenly and do not overlap, the ones
 * that are strongly related (`weights`, by `pairKey`) side by side: it starts from an even spread, then pulls
 * related systems together and pushes overlapping ones apart, on the sphere, until they settle. The result is
 * always the same for the same input.
 */
export function layoutOnSphere(
  discs: readonly Disc[],
  weights: ReadonlyMap<string, number>,
  gap: number,
  minRadius = 0,
): OnSphere {
  const origin = { x: 0, y: 0, z: 0 };
  if (discs.length === 0) return { centers: new Map(), radius: minRadius };
  if (discs.length === 1) return { centers: new Map([[discs[0].id, origin]]), radius: minRadius };

  const sizes = discs.map((disc) => disc.radius + gap / 2);
  const area = sizes.reduce((sum, size) => sum + size * size, 0);
  let radius = Math.max(minRadius, Math.sqrt(area / (4 * COVERAGE)), 2 * Math.max(...sizes) / 1.6);
  const strongest = Math.max(1, ...weights.values());
  const pull = discs.map((a, i) => discs.map((b, j) => (i === j ? 0 : (weights.get(pairKeyOf(a.id, b.id)) ?? 0) / strongest)));

  // the biggest first, so that they get the most room
  const order = discs.map((_, index) => index).sort((a, b) => discs[b].radius - discs[a].radius || discs[a].id.localeCompare(discs[b].id));
  const spread = fibonacciSphere(discs.length);
  let points: Point[] = new Array<Point>(discs.length);
  order.forEach((disc, rank) => (points[disc] = spread[rank]));

  // a crowd costs the square of its size per round: fewer rounds for a big one
  const rounds = discs.length > CROWD ? Math.max(40, Math.round(ITERATIONS * (CROWD / discs.length) ** 2)) : ITERATIONS;
  for (let growth = 0; growth <= MAX_GROWTHS; growth++) {
    points = points.map((point) => onSphere(point, radius));
    for (let step = 0; step < rounds + SETTLING; step++) relax(points, sizes, pull, radius, step < rounds);
    if (overlap(points, sizes) < 0.02 * Math.min(...sizes)) break;
    radius *= GROWTH;
  }
  return { centers: new Map(discs.map((disc, index) => [disc.id, points[index]])), radius };
}

const pairKeyOf = (a: string, b: string): string => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

/** One round: related systems drift together (while `attract`), overlapping ones move apart, all stay on the sphere. */
function relax(points: Point[], sizes: readonly number[], pull: readonly (readonly number[])[], radius: number, attract: boolean): void {
  const moves = points.map(() => ({ x: 0, y: 0, z: 0 }));
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const dx = points[j].x - points[i].x;
      const dy = points[j].y - points[i].y;
      const dz = points[j].z - points[i].z;
      const distance = Math.hypot(dx, dy, dz) || 1e-9;
      const wanted = sizes[i] + sizes[j];
      // positive: they overlap and must part; negative: room between them, which related systems close
      const push = wanted - distance;
      const strength = push > 0 ? push / 2 : attract ? pull[i][j] * push * PULL : 0;
      if (strength === 0) continue;
      const ux = dx / distance;
      const uy = dy / distance;
      const uz = dz / distance;
      moves[i].x -= ux * strength;
      moves[i].y -= uy * strength;
      moves[i].z -= uz * strength;
      moves[j].x += ux * strength;
      moves[j].y += uy * strength;
      moves[j].z += uz * strength;
    }
  }
  points.forEach((point, index) => {
    points[index] = onSphere({ x: point.x + moves[index].x, y: point.y + moves[index].y, z: point.z + moves[index].z }, radius);
  });
}

function onSphere({ x, y, z }: Point, radius: number): Point {
  const length = Math.hypot(x, y, z);
  if (length === 0) return { x: radius, y: 0, z: 0 };
  const scale = radius / length;
  return { x: x * scale, y: y * scale, z: z * scale };
}

/** How much the worst pair overlaps. */
function overlap(points: readonly Point[], sizes: readonly number[]): number {
  let worst = 0;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const distance = Math.hypot(points[j].x - points[i].x, points[j].y - points[i].y, points[j].z - points[i].z);
      worst = Math.max(worst, sizes[i] + sizes[j] - distance);
    }
  }
  return worst;
}

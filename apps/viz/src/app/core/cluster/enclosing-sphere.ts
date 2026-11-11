import type { Point } from './cluster-bounds';

const ROUNDS = 120;

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** A sphere that nearly is the smallest holding all the points (Bădoiu–Clarkson, from their centroid). */
export function enclosingSphere(points: readonly Point[]): { center: Point; radius: number } {
  if (points.length === 0) return { center: { x: 0, y: 0, z: 0 }, radius: 0 };
  const sum = points.reduce((total, { x, y, z }) => ({ x: total.x + x, y: total.y + y, z: total.z + z }), { x: 0, y: 0, z: 0 });
  let center = { x: sum.x / points.length, y: sum.y / points.length, z: sum.z / points.length };
  for (let round = 1; round <= ROUNDS; round++) {
    const farthest = points.reduce((far, point) => (distance(point, center) > distance(far, center) ? point : far));
    const step = 1 / (round + 1);
    center = { x: center.x + (farthest.x - center.x) * step, y: center.y + (farthest.y - center.y) * step, z: center.z + (farthest.z - center.z) * step };
  }
  return { center, radius: Math.max(...points.map((point) => distance(point, center))) };
}

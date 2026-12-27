import type { Point } from './cluster-bounds';

export interface Ball {
  center: Point;
  radius: number;
}

const ROUNDS = 400;

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** How far from `center` the farthest of the balls reaches. */
export const reachFrom = (center: Point, balls: readonly Ball[]): number => balls.reduce((far, ball) => Math.max(far, distance(center, ball.center) + ball.radius), 0);

/**
 * A ball that nearly is the smallest holding all the balls (Bădoiu–Clarkson: the middle steps, less each round, towards
 * the farthest point of the farthest ball). Whatever the rounds, every ball is inside it.
 */
export function enclosingBall(balls: readonly Ball[]): Ball {
  const count = balls.length;
  if (count === 0) return { center: { x: 0, y: 0, z: 0 }, radius: 0 };
  const xs = Float64Array.from(balls, (ball) => ball.center.x);
  const ys = Float64Array.from(balls, (ball) => ball.center.y);
  const zs = Float64Array.from(balls, (ball) => ball.center.z);
  const rs = Float64Array.from(balls, (ball) => ball.radius);
  let [x, y, z] = [xs.reduce((a, b) => a + b) / count, ys.reduce((a, b) => a + b) / count, zs.reduce((a, b) => a + b) / count];
  let best = { x, y, z, radius: Infinity };
  for (let round = 1; round <= ROUNDS + 1; round++) {
    let farthest = 0;
    let reach = -1;
    let away = 0;
    for (let index = 0; index < count; index++) {
      const gap = Math.sqrt((xs[index] - x) ** 2 + (ys[index] - y) ** 2 + (zs[index] - z) ** 2);
      if (gap + rs[index] > reach) [farthest, reach, away] = [index, gap + rs[index], gap];
    }
    if (reach < best.radius) best = { x, y, z, radius: reach };
    if (round > ROUNDS || away === 0) break;
    const move = ((away + rs[farthest]) / away) / (round + 1);
    [x, y, z] = [x + (xs[farthest] - x) * move, y + (ys[farthest] - y) * move, z + (zs[farthest] - z) * move];
  }
  return { center: { x: best.x, y: best.y, z: best.z }, radius: best.radius };
}

/** A sphere that nearly is the smallest holding all the points. */
export const enclosingSphere = (points: readonly Point[]): Ball => enclosingBall(points.map((center) => ({ center, radius: 0 })));

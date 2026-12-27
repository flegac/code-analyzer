import { describe, expect, it } from 'vitest';

import { fibonacciSphere } from '../../clusters/spheres/system-layout';
import { separateOnSphere } from './sphere-separation';

const chord = (d: Float64Array, a: number, b: number, radius: number) =>
  radius * Math.hypot(d[a * 3] - d[b * 3], d[a * 3 + 1] - d[b * 3 + 1], d[a * 3 + 2] - d[b * 3 + 2]);

describe('separateOnSphere', () => {
  it('parts discs that overlap and keeps the points on the sphere', () => {
    const directions = Float64Array.from([1, 0, 0, 0.999, 0.0447, 0, 0, 0, 1]);
    separateOnSphere(directions, [0, 0, 0], [50, 50, 50], [8, 8, 8]);
    expect(chord(directions, 0, 1, 50)).toBeGreaterThanOrEqual(16 * 0.98);
    for (let i = 0; i < 3; i++) expect(Math.hypot(directions[i * 3], directions[i * 3 + 1], directions[i * 3 + 2])).toBeCloseTo(1);
  });

  it('leaves points that are clear of one another where they are', () => {
    const points = fibonacciSphere(6);
    const directions = Float64Array.from(points.flatMap((p) => [p.x, p.y, p.z]));
    const before = [...directions];
    separateOnSphere(directions, points.map(() => 0), points.map(() => 100), points.map(() => 5));
    expect([...directions]).toEqual(before);
  });

  it('does not compare points of different spheres', () => {
    const directions = Float64Array.from([1, 0, 0, 1, 0, 0]);
    separateOnSphere(directions, [0, 1], [50, 80], [8, 8]);
    expect([...directions]).toEqual([1, 0, 0, 1, 0, 0]);
  });

  it('keeps the points clear of a card, but leaves two points as they are', () => {
    const directions = Float64Array.from([1, 0, 0, 0.9995, 0.0316, 0, 0, 1, 0, 0.0316, 0.9995, 0]);
    separateOnSphere(directions, [0, 0, 0, 0], [50, 50, 50, 50], [8, 0, 0, 0], { pointReach: 2 });
    expect(chord(directions, 0, 1, 50)).toBeGreaterThanOrEqual(10 * 0.98);
    expect(chord(directions, 2, 3, 50)).toBeLessThan(2);
  });
});

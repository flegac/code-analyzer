import { describe, expect, it } from 'vitest';

import { type Disc, fibonacciSphere, layoutOnSphere } from './system-layout';

const distance = (a: { x: number; y: number; z: number }, b: typeof a) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const discs = (count: number, radius = 10): Disc[] => Array.from({ length: count }, (_, i) => ({ id: `c${i}`, radius }));
const key = (a: string, b: string) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

describe('fibonacciSphere', () => {
  it('spreads points over the unit sphere', () => {
    const points = fibonacciSphere(50);
    expect(points).toHaveLength(50);
    for (const point of points) expect(Math.hypot(point.x, point.y, point.z)).toBeCloseTo(1);
    // not all on one side
    expect(points.some((p) => p.y > 0.8) && points.some((p) => p.y < -0.8)).toBe(true);
  });
});

describe('layoutOnSphere', () => {
  it('puts a lone system at the origin and none anywhere', () => {
    expect(layoutOnSphere(discs(1), new Map(), 5).centers.get('c0')).toEqual({ x: 0, y: 0, z: 0 });
    expect(layoutOnSphere([], new Map(), 5).centers.size).toBe(0);
  });

  it('keeps every system on the global sphere and clear of the others', () => {
    const { centers, radius } = layoutOnSphere(discs(20), new Map(), 6);
    const points = [...centers.values()];
    for (const point of points) expect(Math.hypot(point.x, point.y, point.z)).toBeCloseTo(radius);
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) expect(distance(points[i], points[j])).toBeGreaterThanOrEqual(2 * 10 + 6 - 0.5);
    }
  });

  it('makes the sphere bigger for bigger or more systems', () => {
    expect(layoutOnSphere(discs(40), new Map(), 5).radius).toBeGreaterThan(layoutOnSphere(discs(10), new Map(), 5).radius);
    expect(layoutOnSphere(discs(10, 30), new Map(), 5).radius).toBeGreaterThan(layoutOnSphere(discs(10, 10), new Map(), 5).radius);
  });

  it('clears what sits in the middle', () => {
    expect(layoutOnSphere(discs(4), new Map(), 5, 500).radius).toBeGreaterThanOrEqual(500);
  });

  it('brings related systems closer than unrelated ones', () => {
    const many = discs(16);
    const related = new Map([[key('c0', 'c9'), 10]]);
    const pulled = layoutOnSphere(many, related, 6).centers;
    const free = layoutOnSphere(many, new Map(), 6).centers;
    expect(distance(pulled.get('c0')!, pulled.get('c9')!)).toBeLessThan(distance(free.get('c0')!, free.get('c9')!));
  });

  it('settles related systems side by side, touching but not overlapping', () => {
    const { centers } = layoutOnSphere(discs(12), new Map([[key('c1', 'c7'), 5]]), 6);
    const apart = distance(centers.get('c1')!, centers.get('c7')!);
    expect(apart).toBeGreaterThanOrEqual(2 * 10 + 6 - 0.5);
    expect(apart).toBeLessThan(2 * 10 + 6 + 15);
  });

  it('gives the same layout for the same input', () => {
    const weights = new Map([[key('c0', 'c3'), 4], [key('c2', 'c5'), 2]]);
    expect(layoutOnSphere(discs(9), weights, 4)).toEqual(layoutOnSphere(discs(9), weights, 4));
  });
});

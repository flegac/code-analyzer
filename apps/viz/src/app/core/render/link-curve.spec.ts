import { describe, expect, it } from 'vitest';

import { type Vec, bundledCurve } from './link-curve';

const at = (x: number, y: number, z = 0): Vec => ({ x, y, z });

describe('bundledCurve', () => {
  it('is a straight line when nothing pulls it', () => {
    expect(bundledCurve(at(0, 0), at(10, 0), [], 1, 8)).toEqual([at(0, 0), at(10, 0)]);
    expect(bundledCurve(at(0, 0), at(10, 0), [at(5, 5)], 0, 8)).toEqual([at(0, 0), at(10, 0)]);
  });

  it('starts and ends on the ends of the link', () => {
    const curve = bundledCurve(at(0, 0), at(10, 0), [at(5, 8)], 0.8, 8);
    expect(curve).toHaveLength(9);
    expect(curve[0]).toEqual(at(0, 0));
    expect(curve[8].x).toBeCloseTo(10);
    expect(curve[8].y).toBeCloseTo(0);
  });

  it('leans towards the bend, more as the tension grows', () => {
    const peak = (tension: number) => Math.max(...bundledCurve(at(0, 0), at(10, 0), [at(5, 8)], tension, 8).map((point) => point.y));
    expect(peak(0.3)).toBeGreaterThan(0);
    expect(peak(0.9)).toBeGreaterThan(peak(0.3));
    expect(peak(1)).toBeLessThanOrEqual(8 + 1e-9);
  });

  it('brings links through the same bend close together in the middle', () => {
    const middle = (to: Vec) => bundledCurve(at(0, 0), to, [at(5, 8)], 1, 8)[4];
    const apart = Math.hypot(middle(at(10, 0)).x - middle(at(10, 4)).x, middle(at(10, 0)).y - middle(at(10, 4)).y);
    expect(apart).toBeLessThan(4);
  });

  it('has no corner: the direction turns little from one piece to the next', () => {
    const curve = bundledCurve(at(0, 0), at(20, 0), [at(4, 10), at(10, 12), at(16, 10)], 1, 16);
    const turns = curve.slice(2).map((point, index) => {
      const a = at(curve[index + 1].x - curve[index].x, curve[index + 1].y - curve[index].y);
      const b = at(point.x - curve[index + 1].x, point.y - curve[index + 1].y);
      return Math.acos(Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y) / (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y) || 1))));
    });
    expect(Math.max(...turns)).toBeLessThan(Math.PI / 6);
  });
});

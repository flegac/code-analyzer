import { describe, expect, it } from 'vitest';

import { type Ball, borderPoint, reach } from './cluster-link-meshes';

const at = { x: 0, y: 0, z: 0 };

describe('reach', () => {
  it('is the radius of a sphere, whatever the way', () => {
    const sphere: Ball = { center: at, radius: 5 };
    expect(reach(sphere, 0.6, 0.8)).toBe(5);
  });

  it('is the distance to the border of a rectangle along the way', () => {
    const block: Ball = { center: at, radius: 5, half: { x: 10, y: 5 } };
    expect(reach(block, 1, 0)).toBe(10);
    expect(reach(block, 0, 1)).toBe(5);
    expect(reach(block, Math.SQRT1_2, Math.SQRT1_2)).toBeCloseTo(5 * Math.SQRT2);
  });
});

describe('borderPoint', () => {
  it('meets a rectangle clear of its corners, keeping 20% of the side at each end', () => {
    const block: Ball = { center: at, radius: 5, half: { x: 10, y: 10 } };
    const point = { x: 0, y: 0 };
    borderPoint(block, Math.SQRT1_2, Math.SQRT1_2, point);
    // the diagonal ray would hit (10, 10): it lands on the right side, inside the middle 60%
    expect(point.x).toBeCloseTo(10);
    expect(point.y).toBeCloseTo(6);
  });

  it('uses the radius of a sphere', () => {
    const sphere: Ball = { center: at, radius: 5 };
    const point = { x: 0, y: 0 };
    borderPoint(sphere, 0.6, 0.8, point);
    expect(point.x).toBeCloseTo(3);
    expect(point.y).toBeCloseTo(4);
  });
});

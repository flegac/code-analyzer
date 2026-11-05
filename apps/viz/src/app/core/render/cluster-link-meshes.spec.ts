import { describe, expect, it } from 'vitest';

import { type Ball, reach } from './cluster-link-meshes';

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

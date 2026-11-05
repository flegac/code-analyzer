import { describe, expect, it } from 'vitest';

import { borderDistance } from './card-border';

const right = { x: 1, y: 0, z: 0 };
const up = { x: 0, y: 1, z: 0 };

describe('borderDistance', () => {
  it('is the half width going sideways and the half height going up', () => {
    expect(borderDistance({ x: 1, y: 0, z: 0 }, right, up, 4, 1)).toBe(4);
    expect(borderDistance({ x: 0, y: 1, z: 0 }, right, up, 4, 1)).toBe(1);
  });

  it('leaves through the side that is hit first when going aslant', () => {
    const d = { x: Math.SQRT1_2, y: Math.SQRT1_2, z: 0 };
    expect(borderDistance(d, right, up, 4, 1)).toBeCloseTo(Math.SQRT2);
    expect(borderDistance(d, right, up, 1, 4)).toBeCloseTo(Math.SQRT2);
  });

  it('is finite when the link comes straight at the screen', () => {
    expect(borderDistance({ x: 0, y: 0, z: 1 }, right, up, 4, 1)).toBe(4);
  });
});

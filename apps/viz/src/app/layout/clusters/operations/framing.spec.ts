import { describe, expect, it } from 'vitest';

import { boxAround, enclosing } from './framing';

const at = (x: number, y: number, z = 0) => ({ x, y, z });

describe('boxAround', () => {
  it('holds every block', () => {
    const box = boxAround([
      { center: at(0, 0), width: 4, height: 2 },
      { center: at(10, 5), width: 2, height: 2 },
    ]);
    expect(box).toEqual({ center: at(4.5, 2.5), width: 13, height: 7 });
  });
});

describe('enclosing', () => {
  it('is the sphere itself for one', () => {
    expect(enclosing([{ center: at(1, 2, 3), radius: 4 }])).toEqual({ center: at(1, 2, 3), radius: 4 });
  });

  it('reaches the far side of the spheres from the middle of their centres', () => {
    const sphere = enclosing([
      { center: at(-5, 0), radius: 1 },
      { center: at(5, 0), radius: 2 },
    ]);
    expect(sphere.center).toEqual(at(0, 0));
    expect(sphere.radius).toBe(7);
  });
});

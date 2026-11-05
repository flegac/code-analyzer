import { describe, expect, it } from 'vitest';

import { type FitItem, clampedHeight, fitLabels } from './label-fit';

const item = (id: string, x: number, y: number, weight = 1, wanted = 20): FitItem => ({ id, x, y, aspect: 4, weight, wanted });
const view = { min: 8, max: 20 };

describe('clampedHeight', () => {
  it('follows the scene between the two bounds', () => {
    expect(clampedHeight(1, 100, 1, 1000, view)).toBe(10);
    expect(clampedHeight(1, 200, 1, 1000, view)).toBe(8);
    expect(clampedHeight(1, 10, 1, 1000, view)).toBe(20);
  });
});

describe('fitLabels', () => {
  it('keeps labels that do not overlap as they are', () => {
    const fitted = fitLabels([item('a', 0, 0), item('b', 400, 0)], { minHeight: 8 });
    expect(fitted.get('a')).toEqual({ x: 0, y: 0, height: 20 });
    expect(fitted.get('b')?.height).toBe(20);
  });

  it('shrinks the lighter of two labels at the same place, and leaves it out when it gets too small', () => {
    const fitted = fitLabels([item('big', 0, 0, 10), item('small', 0, 0, 1)], { minHeight: 8, shiftHeights: 0 });
    expect(fitted.get('big')?.height).toBe(20);
    expect(fitted.has('small')).toBe(false);
  });

  it('moves apart what can be, before shrinking', () => {
    const fitted = fitLabels([item('a', 0, 0, 1), item('b', 0, 10, 1)], { minHeight: 8 });
    expect(fitted.get('a')?.height).toBe(20);
    expect(fitted.get('b')?.height).toBe(20);
    expect(Math.abs(fitted.get('a')!.y - fitted.get('b')!.y)).toBeGreaterThanOrEqual(20);
  });
});

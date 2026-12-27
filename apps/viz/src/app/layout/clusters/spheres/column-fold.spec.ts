import { describe, expect, it } from 'vitest';

import { placeLines } from './column-fold';

const block = (id: string, width = 10) => [id, { id, width, height: 10 }] as const;

describe('placeLines', () => {
  it('keeps a stack that is not much taller than wide', () => {
    const sizes = new Map(['a', 'b', 'c'].map((id) => block(id, 30)));
    const { centers } = placeLines([['a'], ['b'], ['c']], sizes, 2, 1.6);
    expect(new Set([...centers.values()].map((at) => at.x)).size).toBe(1);
  });

  it('folds a tall stack into columns, keeping the order of the layers', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const sizes = new Map(ids.map(block));
    const { centers } = placeLines(ids.map((id) => [id]), sizes, 2, 1.6);
    const xs = [...centers.values()].map((at) => at.x);
    const ys = [...centers.values()].map((at) => at.y);
    expect(new Set(xs).size).toBeGreaterThan(1);
    expect(centers.get('a')!.x).toBeLessThan(centers.get('h')!.x);
    expect((Math.max(...xs) - Math.min(...xs) + 10) / (Math.max(...ys) - Math.min(...ys) + 10)).toBeGreaterThan(0.8);
  });

  it('places nothing without lines', () => {
    expect(placeLines([], new Map(), 2, 1.6).centers.size).toBe(0);
  });
});

import { describe, expect, it } from 'vitest';

import { type Tie, crossingCost, untangle } from './crossings';

const positions = (...points: [number, number][]): Float64Array => Float64Array.from(points.flatMap(([x, y]) => [x, y, 0]));

describe('crossingCost', () => {
  const sizes = [1, 1, 1, 1];

  it('counts two links that cross', () => {
    const ties: Tie[] = [
      { a: 0, b: 1, weight: 1 },
      { a: 2, b: 3, weight: 1 },
    ];
    expect(crossingCost(positions([0, 0], [10, 10], [0, 10], [10, 0]), sizes, 0, ties)).toBe(1);
  });

  it('counts nothing for links that do not cross', () => {
    const ties: Tie[] = [
      { a: 0, b: 1, weight: 1 },
      { a: 2, b: 3, weight: 1 },
    ];
    expect(crossingCost(positions([0, 0], [10, 0], [0, 10], [10, 10]), sizes, 0, ties)).toBe(0);
  });

  it('counts a link that runs through another sphere', () => {
    const ties: Tie[] = [{ a: 0, b: 1, weight: 1 }];
    expect(crossingCost(positions([0, 0], [10, 0], [5, 0.2], [0, 50]), sizes, 0, ties)).toBeGreaterThan(0);
  });
});

describe('untangle', () => {
  it('exchanges two spheres to get rid of a crossing', () => {
    const sizes = [1, 1, 1, 1];
    // 0-1 and 2-3 cross on the corners of a square; swapping 2 and 3 uncrosses them
    const position = positions([0, 0], [10, 10], [0, 10], [10, 0]);
    const ties: Tie[] = [
      { a: 0, b: 1, weight: 1 },
      { a: 2, b: 3, weight: 1 },
    ];
    untangle(position, sizes, 0, ties, () => undefined, () => false);
    expect(crossingCost(position, sizes, 0, ties)).toBe(0);
  });
});

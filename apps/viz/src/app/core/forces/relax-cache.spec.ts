import { describe, expect, it } from 'vitest';

import { relaxedOnSphere } from './relax-cache';
import { relaxOnSphere } from './sphere-relax';

const spread = () => Float64Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1, -1, 0, 0, 0, -1, 0]);
const links = [{ a: 0, b: 3, weight: 1 }, { a: 1, b: 4, weight: 2 }];

describe('relaxedOnSphere', () => {
  it('gives what relaxOnSphere gives, and the same again for the same nodes', () => {
    const direct = spread();
    relaxOnSphere(direct, [0, 0, 0, 0, 0], links);
    const first = relaxedOnSphere(spread(), [0, 0, 0, 0, 0], links, ['a', 'b', 'c', 'd', 'e']);
    expect([...first]).toEqual([...direct]);
    expect(relaxedOnSphere(spread(), [0, 0, 0, 0, 0], links, ['a', 'b', 'c', 'd', 'e'])).toBe(first);
  });

  it('works the directions out again for other nodes', () => {
    const first = relaxedOnSphere(spread(), [0, 0, 0, 0, 0], links, ['a', 'b', 'c', 'd', 'e']);
    expect(relaxedOnSphere(spread(), [0, 0, 0, 0, 0], links, ['a', 'b', 'c', 'd', 'f'])).not.toBe(first);
  });
});

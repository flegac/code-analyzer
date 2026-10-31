import { describe, expect, it } from 'vitest';

import { assignRadii } from './spherical-constraint-force';

const radii = [10, 20];
const free = (degree: number) => ({ layer: 0, degree });

describe('assignRadii', () => {
  it('shares free nodes among the spheres, the most connected going inside', () => {
    const assigned = assignRadii([free(1), free(9), free(5), free(0), free(3), free(7)], radii);

    expect(assigned).toEqual([20, 10, 20, 20, 20, 10]);
  });

  it('keeps a bound node on its sphere, whatever its connectivity', () => {
    const assigned = assignRadii([{ layer: 2, degree: 99 }, { layer: 1, degree: 0 }, free(5)], radii);

    expect(assigned.slice(0, 2)).toEqual([20, 10]);
  });

  it('shares only the free nodes among the spheres', () => {
    const inputs = [{ layer: 1, degree: 0 }, { layer: 1, degree: 0 }, free(4), free(8), free(2), free(6)];

    const assigned = assignRadii(inputs, radii);

    expect(assigned.slice(0, 2)).toEqual([10, 10]);
    expect(assigned[3]).toBe(10);
    expect(assigned[4]).toBe(20);
  });

  it('puts a layer number beyond the last sphere on the outermost one', () => {
    expect(assignRadii([{ layer: 7, degree: 0 }], radii)).toEqual([20]);
  });

  it('copes with a single sphere and with no node', () => {
    expect(assignRadii([free(1), free(2)], [15])).toEqual([15, 15]);
    expect(assignRadii([], radii)).toEqual([]);
  });
});

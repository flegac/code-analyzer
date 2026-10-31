import { describe, expect, it } from 'vitest';

import type { GraphNode } from '../graph/graph-node';
import { Fixers, assignRadii } from './spherical-constraint-force';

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

describe('hard fixer', () => {
  it('puts the node on the sphere and keeps its velocity tangent to it', () => {
    const node = { x: 3, y: 4, z: 0, vx: 10, vy: 0, vz: 5 } as GraphNode;

    Fixers.hard(node, 5, 10, 1);

    expect(Math.hypot(node.x, node.y, node.z)).toBeCloseTo(10);
    expect((node.vx ?? 0) * node.x + (node.vy ?? 0) * node.y + (node.vz ?? 0) * node.z).toBeCloseTo(0);
    expect(node.vz).toBe(5);
  });

  it('copes with nodes that have no velocity yet', () => {
    const node = { x: 3, y: 4, z: 0 } as GraphNode;

    Fixers.hard(node, 5, 10, 1);

    expect(node.x).toBeCloseTo(6);
  });
});

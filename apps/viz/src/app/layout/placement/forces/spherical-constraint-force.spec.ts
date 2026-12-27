import { describe, expect, it } from 'vitest';

import type { GraphNode } from '../../../graph/model/graph-node';
import { GraphNode as Node } from '../../../graph/model/graph-node';
import { Fixers, assignRadii, sphericalConstraint } from './spherical-constraint-force';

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

    Fixers.hard(node, 5, 10);

    expect(Math.hypot(node.x, node.y, node.z)).toBeCloseTo(10);
    expect((node.vx ?? 0) * node.x + (node.vy ?? 0) * node.y + (node.vz ?? 0) * node.z).toBeCloseTo(0);
    expect(node.vz).toBe(5);
  });

  it('copes with nodes that have no velocity yet', () => {
    const node = { x: 3, y: 4, z: 0 } as GraphNode;

    Fixers.hard(node, 5, 10);

    expect(node.x).toBeCloseTo(6);
  });
});

describe('sphericalConstraint', () => {
  const place = (id: string, x: number, y: number, z: number) => {
    const node = new Node(id);
    Object.assign(node, { x, y, z });
    return node;
  };

  it('keeps each node on a sphere around the centre of its own system', () => {
    const left = { center: { x: -100, y: 0, z: 0 }, radii: [10, 20] };
    const right = { center: { x: 100, y: 0, z: 0 }, radii: [5, 15] };
    const nodes = [place('a', -95, 3, 1), place('b', -80, 30, 4), place('c', 103, 2, 1), place('d', 90, 40, 2)];
    const systems = new Map([['a', left], ['b', left], ['c', right], ['d', right]]);
    const force = sphericalConstraint({
      systemOf: (node) => systems.get(node.id)!,
      power: 1,
      fixer: Fixers.hard,
      layerOf: (node) => (node.id === 'a' || node.id === 'c' ? 1 : 2),
    });

    force.initialize(nodes);
    force(1);

    const distanceFromCentre = (node: Node, centre: { x: number; y: number; z: number }) =>
      Math.hypot(node.x - centre.x, node.y - centre.y, node.z - centre.z);
    expect(distanceFromCentre(nodes[0], left.center)).toBeCloseTo(10);
    expect(distanceFromCentre(nodes[1], left.center)).toBeCloseTo(20);
    expect(distanceFromCentre(nodes[2], right.center)).toBeCloseTo(5);
    expect(distanceFromCentre(nodes[3], right.center)).toBeCloseTo(15);
  });

  it('shares the free nodes among the spheres of their own system only', () => {
    const small = { center: { x: 0, y: 0, z: 0 }, radii: [10, 20] };
    const other = { center: { x: 500, y: 0, z: 0 }, radii: [100, 200] };
    const nodes = [place('a', 1, 2, 3), place('b', 4, 5, 6), place('c', 501, 2, 3)];
    const systems = new Map([['a', small], ['b', small], ['c', other]]);
    const force = sphericalConstraint({ systemOf: (node) => systems.get(node.id)!, power: 1, fixer: Fixers.hard, layerOf: () => 0 });

    force.initialize(nodes);
    force(1);

    expect(Math.hypot(nodes[2].x - 500, nodes[2].y, nodes[2].z)).toBeGreaterThanOrEqual(100 - 1e-6);
    expect([10, 20]).toContain(Math.round(Math.hypot(nodes[0].x, nodes[0].y, nodes[0].z)));
  });
});

import { describe, expect, it } from 'vitest';

import { GraphNode } from '../graph/graph-node';
import { buildSystems, countProjects, outerRadius, regularIntervals, systemLookup } from './sphere-systems';

const options = { depth: 2, unit: 1, gap: 10 };
const distance = (a: { center: { x: number; y: number; z: number } }, b: typeof a) =>
  Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y, a.center.z - b.center.z);

describe('buildSystems', () => {
  it('makes a single system at the origin without sub-projects', () => {
    const [only, ...others] = buildSystems(new Map([[null, 100]]), options);
    expect(others).toEqual([]);
    expect(only.id).toBeNull();
    expect(only.center).toEqual({ x: 0, y: 0, z: 0 });
    expect(only.radii).toEqual([10, 20]);
  });

  it('keeps one system when only one sub-project is told apart', () => {
    expect(buildSystems(new Map([['a', 100]]), options)).toHaveLength(1);
  });

  it('puts two sub-projects side by side, clear of one another, biggest first', () => {
    const [big, small] = buildSystems(new Map([['small', 25], ['big', 100]]), options);
    expect([big.id, small.id]).toEqual(['big', 'small']);
    expect(distance(big, small)).toBeGreaterThanOrEqual(outerRadius(big) + outerRadius(small) + options.gap - 1e-6);
  });

  it('sizes each system by its nodes', () => {
    const [big, small] = buildSystems(new Map([['big', 400], ['small', 100]]), options);
    expect(outerRadius(big)).toBeCloseTo(2 * outerRadius(small));
  });

  it('keeps every pair of sub-projects apart on a ring', () => {
    const systems = buildSystems(new Map([['a', 100], ['b', 80], ['c', 60], ['d', 40], ['e', 20]]), options);
    for (const [i, first] of systems.entries()) {
      for (const second of systems.slice(i + 1)) {
        expect(distance(first, second)).toBeGreaterThanOrEqual(outerRadius(first) + outerRadius(second) + options.gap - 1e-6);
      }
    }
  });

  it('puts the nodes that belong to none in the middle, clear of the ring', () => {
    const systems = buildSystems(new Map<string | null, number>([[null, 50], ['a', 100], ['b', 100]]), options);
    const middle = systems.find((entry) => entry.id === null);
    expect(middle?.center).toEqual({ x: 0, y: 0, z: 0 });
    for (const other of systems.filter((entry) => entry.id !== null)) {
      expect(distance(middle!, other)).toBeGreaterThanOrEqual(outerRadius(middle!) + outerRadius(other) + options.gap - 1e-6);
    }
  });

  it('is repeatable', () => {
    const counts = new Map([['a', 10], ['b', 10], ['c', 10]]);
    expect(buildSystems(counts, options)).toEqual(buildSystems(counts, options));
  });
});

describe('regularIntervals', () => {
  it('spaces the values evenly, or gives the first for a single one', () => {
    expect(regularIntervals(3, 10, 20)).toEqual([10, 15, 20]);
    expect(regularIntervals(1, 10, 20)).toEqual([10]);
  });
});

describe('countProjects and systemLookup', () => {
  const node = (id: string, project: string | null) => {
    const result = new GraphNode(id);
    result.write('project', project);
    return result;
  };

  it('counts nodes by project', () => {
    const counts = countProjects([node('a', 'x'), node('b', 'x'), node('c', null)]);
    expect([...counts]).toEqual([['x', 2], [null, 1]]);
  });

  it('finds the system of a node, falling back to the shared one', () => {
    const systems = buildSystems(new Map<string | null, number>([[null, 5], ['x', 50], ['y', 50]]), options);
    const find = systemLookup(systems);
    expect(find(node('a', 'y'))?.id).toBe('y');
    expect(find(node('b', null))?.id).toBeNull();
    expect(find(node('c', 'unknown'))?.id).toBeNull();
  });

  it('gives the lone system to every node', () => {
    const find = systemLookup(buildSystems(new Map([[null, 5]]), options));
    expect(find(node('a', 'anything'))?.id).toBeNull();
  });
});

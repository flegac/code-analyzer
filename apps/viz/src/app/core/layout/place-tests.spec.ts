import { describe, expect, it } from 'vitest';

import type { Point } from '../cluster/cluster-bounds';
import type { CodeEdge, CodeNode } from '../graph/code-graph';
import type { SphereSystem } from '../projects/sphere-systems';
import { TEST_SHELL, addTests } from './place-tests';
import type { Placement } from './placement';

const system = (id: string, x: number): SphereSystem => ({ id, center: { x, y: 0, z: 0 }, radii: [5, 8], nodeCount: 4 });
const left = system('left', 0);
const right = system('right', 100);
const at = (x: number, y: number): Point => ({ x, y, z: 0 });

const base: Placement = {
  kind: 'hierarchy',
  systems: [left, right],
  solarClusters: [{ id: 'right', parent: null, depth: 0, center: right.center, radius: 10 }],
  blocks: [],
  languageBoxes: [],
  positions: new Map([['a', at(0, 5)], ['b', at(100, -5)]]),
  systemOf: (id) => (id === 'a' ? left : id === 'b' ? right : undefined),
  positionOf: (id) => base.positions.get(id),
};
const test = (id: string): CodeNode => ({ id, kind: 'function', attrs: { test: true } });
const calls = (source: string, target: string): CodeEdge => ({ source, target, kind: 'calls' });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('addTests', () => {
  const placed = addTests(base, [test('t1'), test('t2'), test('helper')], [calls('t1', 'a'), calls('t2', 'b'), calls('t2', 'helper')], 1);

  it('puts a test in the cluster of what it uses, on the outside, on the side of it', () => {
    const t1 = placed.positions.get('t1')!;
    expect(placed.systemOf('t1')).toBe(left);
    expect(distance(t1, left.center)).toBeCloseTo(8 + TEST_SHELL);
    expect(t1.y).toBeGreaterThan(0);
    expect(placed.systemOf('t2')).toBe(right);
  });

  it('lets what is only linked to a test follow it', () => {
    expect(placed.systemOf('helper')).toBe(right);
  });

  it('leaves the rest where it was and makes room in the bubble of the cluster', () => {
    expect(placed.positions.get('a')).toEqual(at(0, 5));
    expect(placed.solarClusters[0].radius).toBeGreaterThan(10);
  });

  it('keeps tests of one cluster apart', () => {
    const spots = [test('x1'), test('x2'), test('x3')];
    const crowded = addTests(base, spots, spots.map((spot) => calls(spot.id, 'a')), 1);
    const points = spots.map((spot) => crowded.positions.get(spot.id)!);
    expect(Math.min(distance(points[0], points[1]), distance(points[1], points[2]), distance(points[0], points[2]))).toBeGreaterThanOrEqual(2);
  });
});

import { describe, expect, it } from 'vitest';

import type { Point } from '../../clusters/operations/cluster-bounds';
import type { CodeEdge, CodeNode } from '../../../graph/model/code-graph';
import type { SphereSystem } from '../../clusters/spheres/sphere-systems';
import { addTests } from './place-tests';
import type { Placement } from './placement';
import { distance } from '../../../../testing/fixtures';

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
  blockOf: () => undefined,
  positionOf: (id) => base.positions.get(id),
};
const test = (id: string): CodeNode => ({ id, kind: 'function', attrs: { test: true } });
const calls = (source: string, target: string): CodeEdge => ({ source, target, kind: 'calls' });

describe('addTests', () => {
  const placed = addTests(base, [test('t1'), test('t2'), test('helper')], [calls('t1', 'a'), calls('t2', 'b'), calls('t2', 'helper')], 1);

  it('puts a test in the cluster of what it uses, inside its bubble, near it and clear of it', () => {
    const t1 = placed.positions.get('t1')!;
    expect(placed.systemOf('t1')).toBe(left);
    expect(distance(t1, left.center)).toBeLessThan(8 + 1.8);
    expect(distance(t1, at(0, 5))).toBeGreaterThanOrEqual(2.2);
    expect(distance(t1, at(0, 5))).toBeLessThan(8);
    expect(placed.systemOf('t2')).toBe(right);
  });

  it('lets what is only linked to a test follow it', () => {
    expect(placed.systemOf('helper')).toBe(right);
  });

  it('leaves the rest, and the bubbles of the clusters, as they were', () => {
    expect(placed.positions.get('a')).toEqual(at(0, 5));
    expect(placed.solarClusters).toEqual(base.solarClusters);
    for (const id of ['t1', 't2', 'helper']) expect(distance(placed.positions.get(id)!, placed.systemOf(id)!.center)).toBeLessThanOrEqual(10);
  });

  it('keeps tests of one cluster apart', () => {
    const spots = [test('x1'), test('x2'), test('x3')];
    const crowded = addTests(base, spots, spots.map((spot) => calls(spot.id, 'a')), 1);
    const points = spots.map((spot) => crowded.positions.get(spot.id)!);
    expect(Math.min(distance(points[0], points[1]), distance(points[1], points[2]), distance(points[0], points[2]))).toBeGreaterThanOrEqual(2);
  });
});

import { describe, expect, it } from 'vitest';

import type { SolarCluster } from '../projects/solar-system';
import type { ClusterBounds } from './cluster-bounds';
import { snapToLayout } from './layout-bubbles';

const bound = (group: string, members: string[]): ClusterBounds => ({ key: group, group, layer: null, size: members.length, members, center: { x: 50, y: 0, z: 0 }, radius: 500 });
const solar = (id: string, x: number, radius: number): SolarCluster => ({ id, parent: null, depth: 0, center: { x, y: 0, z: 0 }, radius });
const positions = new Map([['a', { x: 1, y: 0, z: 0 }], ['b', { x: -1, y: 0, z: 0 }], ['c', { x: 101, y: 0, z: 0 }]]);

describe('snapToLayout', () => {
  it('takes the sphere of the layout when the nodes are in it', () => {
    const [snapped] = snapToLayout([bound('x', ['a', 'b'])], [solar('x', 0, 10)], positions);
    expect(snapped.center.x).toBe(0);
    expect(snapped.radius).toBe(10);
  });

  it('is the smallest sphere around the nodes when it fits in the layout one', () => {
    const measured = { ...bound('x', ['a', 'b']), center: { x: 0, y: 0, z: 0 }, radius: 1 };
    const [snapped] = snapToLayout([measured], [solar('x', 0, 10)], positions);
    expect(snapped.radius).toBeCloseTo(1);
    expect(Math.abs(snapped.center.x)).toBeLessThan(1e-6);
  });

  it('picks, among clusters of the same name, the one holding the nodes', () => {
    const [snapped] = snapToLayout([bound('x', ['c'])], [solar('x', 0, 10), solar('x', 100, 7)], positions);
    expect(snapped.radius).toBe(7);
  });

  it('gives a name shared by several clusters one sphere in each', () => {
    const snapped = snapToLayout([bound('x', ['a', 'c'])], [solar('x', 0, 10), solar('x', 100, 7)], positions);
    expect(snapped.map((one) => [one.members, one.radius])).toEqual([[['a'], 10], [['c'], 7]]);
    expect(new Set(snapped.map((one) => one.key)).size).toBe(2);
  });

  it('keeps the measured sphere when the nodes have left the layout one, or the layout knows no such cluster', () => {
    const measured = bound('x', ['a', 'c']);
    expect(snapToLayout([measured], [solar('x', 0, 10)], positions)[0]).toBe(measured);
    expect(snapToLayout([measured], [solar('y', 0, 10)], positions)[0]).toBe(measured);
  });
});

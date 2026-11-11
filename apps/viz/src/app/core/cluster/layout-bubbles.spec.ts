import { describe, expect, it } from 'vitest';

import type { SolarCluster } from '../projects/solar-system';
import type { ClusterBounds } from './cluster-bounds';
import { snapToLayout } from './layout-bubbles';
import type { DrawnCluster } from './render-spheres';

const bound = (group: string, members: string[]): ClusterBounds => ({ key: group, group, layer: null, size: members.length, members, center: { x: 50, y: 0, z: 0 }, radius: 500 });
const drawn = (id: string, x: number, radius: number, tight = radius / 2): DrawnCluster<SolarCluster> => ({
  cluster: { id, parent: null, depth: 0, center: { x, y: 0, z: 0 }, radius },
  ball: { center: { x, y: 0, z: 0 }, radius: tight },
  parent: null,
  shown: true,
});
const positions = new Map([['a', { x: 1, y: 0, z: 0 }], ['b', { x: -1, y: 0, z: 0 }], ['c', { x: 101, y: 0, z: 0 }]]);

describe('snapToLayout', () => {
  it('takes the drawn sphere of the cluster when the nodes are in its room', () => {
    const [snapped] = snapToLayout([bound('x', ['a', 'b'])], [drawn('x', 0, 10, 2)], positions);
    expect(snapped.center.x).toBe(0);
    expect(snapped.radius).toBe(2);
  });

  it('picks, among clusters of the same name, the one holding the nodes', () => {
    const [snapped] = snapToLayout([bound('x', ['c'])], [drawn('x', 0, 10), drawn('x', 100, 7, 3)], positions);
    expect(snapped.radius).toBe(3);
  });

  it('gives a name shared by several clusters one sphere in each', () => {
    const snapped = snapToLayout([bound('x', ['a', 'c'])], [drawn('x', 0, 10, 5), drawn('x', 100, 7, 3)], positions);
    expect(snapped.map((one) => [one.members, one.radius])).toEqual([[['a'], 5], [['c'], 3]]);
    expect(new Set(snapped.map((one) => one.key)).size).toBe(2);
  });

  it('keeps the measured sphere when the nodes have left the room, or the layout knows no such cluster', () => {
    const measured = bound('x', ['a', 'c']);
    expect(snapToLayout([measured], [drawn('x', 0, 10)], positions)[0]).toBe(measured);
    expect(snapToLayout([measured], [drawn('y', 0, 10)], positions)[0]).toBe(measured);
  });
});

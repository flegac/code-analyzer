import { describe, expect, it } from 'vitest';

import type { SolarCluster } from '../projects/solar-system';
import type { ClusterBounds } from './cluster-bounds';
import { inGroup, snapToLayout } from './layout-bubbles';
import type { DrawnCluster } from './render-spheres';

const bound = (group: string, members: string[]): ClusterBounds => ({ key: group, group, layer: null, size: members.length, members, center: { x: 50, y: 0, z: 0 }, radius: 500 });
const drawn = (id: string, x: number, radius: number, container: DrawnCluster<SolarCluster> | null = null): DrawnCluster<SolarCluster> => ({
  cluster: { id, parent: container?.cluster.id ?? null, depth: 0, center: { x, y: 0, z: 0 }, radius: radius * 2 },
  ball: { center: { x, y: 0, z: 0 }, radius },
  parent: container?.cluster ?? null,
  container: container?.cluster ?? null,
  shown: true,
});

describe('snapToLayout', () => {
  const top = drawn('g', 0, 10);
  const inner = drawn('g.a', 2, 3, top);
  const all = [top, inner];

  it('takes the drawn sphere of the outermost cluster of the group the nodes are in', () => {
    const where = new Map([['n1', inner], ['n2', top]]);
    const [snapped] = snapToLayout([bound('g', ['n1', 'n2'])], all, (id) => where.get(id));
    expect(snapped.radius).toBe(10);
  });

  it('finds the cluster the layout named after a folder below the group', () => {
    const [snapped] = snapToLayout([bound('g', ['n1'])], [drawn('h', 0, 50), drawn('g.a', 2, 3, drawn('h', 0, 50))], (id) => (id === 'n1' ? drawn('g.a', 2, 3, drawn('h', 0, 50)) : undefined));
    expect(snapped.radius).toBe(3);
  });

  it('leaves out the nodes laid out in no cluster of the group, and gives each project its sphere', () => {
    const other = drawn('g', 100, 7);
    const where = new Map([['n1', inner], ['far', undefined], ['n3', other]]);
    const snapped = snapToLayout([bound('g', ['n1', 'far', 'n3'])], [...all, other], (id) => where.get(id));
    expect(snapped.map((one) => [one.members, one.radius])).toEqual([[['n1'], 10], [['n3'], 7]]);
    expect(new Set(snapped.map((one) => one.key)).size).toBe(2);
  });

  it('keeps the measured sphere of a group the layout has no cluster for', () => {
    const measured = bound('x', ['n1']);
    expect(snapToLayout([measured], all, () => top)[0]).toBe(measured);
  });

  it('tells what goes on from a group', () => {
    expect([inGroup('g.a', 'g'), inGroup('g\u0000users', 'g'), inGroup('gx', 'g')]).toEqual([true, true, false]);
  });
});

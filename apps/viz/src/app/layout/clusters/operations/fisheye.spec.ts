import { describe, expect, it } from 'vitest';

import { carried, fisheye, heldBy } from './fisheye';
import { distance } from '../../../../testing/fixtures';

const holder = { center: { x: 10, y: 0, z: 0 }, radius: 100 };
const group = (id: string, x: number, y: number, radius: number, rank: number) => ({ id, center: { x: 10 + x, y, z: 0 }, radius, rank });
const groups = [group('a', 50, 0, 30, 0), group('b', 0, 50, 20, 1), group('c', -50, 0, 20, 2), group('d', 0, -50, 10, 3)];
const plane = { right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 } };

describe('fisheye', () => {
  it('gives the cluster looked at the middle and most of the room, the holder not moving', () => {
    const found = fisheye(holder, groups, 'b', plane);
    expect(found.get('b')!.center).toEqual(holder.center);
    expect(found.get('b')!.radius).toBeGreaterThan(60);
  });

  it('keeps every sphere inside the holder and clear of the others', () => {
    const found = [...fisheye(holder, groups, 'b', plane).values()];
    for (const [index, one] of found.entries()) {
      expect(distance(one.center, holder.center) + one.radius).toBeLessThanOrEqual(holder.radius);
      for (const other of found.slice(index + 1)) expect(distance(one.center, other.center)).toBeGreaterThanOrEqual(one.radius + other.radius);
    }
  });

  it('goes round clockwise from the top in the order of the ranks, wherever the spheres were', () => {
    const at = (id: string) => fisheye(holder, groups, 'd', plane).get(id)!.center;
    expect(at('a').y).toBeGreaterThan(50);
    expect(at('b').x).toBeGreaterThan(at('a').x);
    expect(at('c').y).toBeLessThan(-50);
  });

  it('leaves the others where they are when another one is looked at', () => {
    const before = fisheye(holder, groups, 'b', plane);
    const after = fisheye(holder, groups, 'c', plane);
    expect(after.get('a')!.center).toEqual(before.get('a')!.center);
    expect(after.get('d')!.center).toEqual(before.get('d')!.center);
  });
});

describe('carried', () => {
  it('moves and scales a point with its sphere', () => {
    const found = carried({ x: 12, y: 0, z: 0 }, { center: { x: 10, y: 0, z: 0 }, radius: 4 }, { center: { x: 0, y: 1, z: 0 }, radius: 12 });
    expect(found).toEqual({ x: 6, y: 1, z: 0, zoom: 3 });
  });
});

describe('heldBy', () => {
  const element = (name: string, project: string, ...chain: string[]) => ({ name, project, chain });
  const elements = [element('x', 'one', 'a1', 'a', 'root'), element('y', 'one', 'b', 'root'), element('own', 'one', 'root'), element('z', 'two', 'c', 'root')];

  it('gathers the elements of the sub-project by the cluster right inside the holder', () => {
    const found = heldBy(elements, (one) => one.chain, (one) => one.project, 'a', 'root');
    expect([...found].map(([group, held]) => [group, held.map((one) => one.name)])).toEqual([['a', ['x']], ['b', ['y']], ['', ['own']]]);
  });
});

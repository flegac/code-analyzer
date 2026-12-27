import { describe, expect, it } from 'vitest';

import { coneTree } from './cone-tree';

const options = { levelGap: 10, leaf: 2, row: 3, slope: 0 };
const ids = ['a', 'a.x', 'a.y', 'a.z', 'a.x::f', 'a.x::g', 'b', 'b.w'];

describe('coneTree', () => {
  const places = coneTree(ids, [], options);

  it('hangs every level under its parent', () => {
    expect(places.get('a')!.y - places.get('a.x')!.y).toBe(10);
    expect(places.get('a.x')!.y - places.get('a.x::f')!.y).toBe(5);
    expect(places.get('a.x::f')!.y - places.get('a.x::g')!.y).toBe(3);
  });

  it('puts the leaves of a branch in a column under it', () => {
    expect([places.get('a.x::f')!.x, places.get('a.x::f')!.z]).toEqual([places.get('a.x')!.x, places.get('a.x')!.z]);
  });

  it('keeps the children of one parent apart, in space', () => {
    const [x, y] = [places.get('a.x')!, places.get('a.y')!];
    expect(Math.hypot(x.x - y.x, x.z - y.z)).toBeGreaterThanOrEqual(2 * options.leaf);
  });

  it('spreads them on a plane of their own, not along a line', () => {
    expect(new Set([...places.values()].map((place) => Math.round(place.z))).size).toBeGreaterThan(1);
  });

  it('hangs a wide ring deeper than a narrow one', () => {
    const wide = coneTree(['a', ...Array.from({ length: 8 }, (_, i) => [`a.${i}`, `a.${i}::c`, `a.${i}::d`]).flat()], [], { ...options, slope: 5 });
    expect(wide.get('a')!.y - wide.get('a.1')!.y).toBeGreaterThan(10);
  });

  it('is the same every time', () => expect(coneTree(ids, [], options)).toEqual(places));

  it('sets the branches that are used together close to one another', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'].flatMap((id) => [id, `${id}.x`, `${id}.y`]);
    const uses = [{ source: 'a.x', target: 'f.x', weight: 10 }];
    const places = coneTree(ids, uses, { levelGap: 10, leaf: 1, row: 1, slope: 0.3 });
    const apart = (p: string, q: string) => Math.hypot(places.get(p)!.x - places.get(q)!.x, places.get(p)!.z - places.get(q)!.z);
    expect(apart('a', 'f')).toBeLessThan(apart('a', 'c') + 1e-6);
  });
});

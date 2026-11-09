import { describe, expect, it } from 'vitest';

import { coneTree } from './cone-tree';

const options = { levelGap: 10, leaf: 2 };

describe('coneTree', () => {
  const places = coneTree(['a', 'a.x', 'a.y', 'a.x::f', 'b'], options);

  it('puts every node one level under its parent', () => {
    expect(places.get('a')!.y).toBe(places.get('b')!.y);
    expect(places.get('a')!.y - places.get('a.x')!.y).toBe(10);
    expect(places.get('a.x')!.y - places.get('a.x::f')!.y).toBe(10);
  });

  it('keeps the children of one parent apart', () => {
    const [x, y] = [places.get('a.x')!, places.get('a.y')!];
    expect(Math.hypot(x.x - y.x, x.z - y.z)).toBeGreaterThanOrEqual(2 * options.leaf);
  });

  it('puts an only child right under its parent', () => {
    const [parent, child] = [places.get('a.x')!, places.get('a.x::f')!];
    expect([child.x, child.z]).toEqual([parent.x, parent.z]);
  });

  it('is the same every time', () => expect(coneTree(['a', 'a.x', 'a.y', 'a.x::f', 'b'], options)).toEqual(places));
});

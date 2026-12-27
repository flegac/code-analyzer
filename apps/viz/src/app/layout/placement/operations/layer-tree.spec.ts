import { describe, expect, it } from 'vitest';

import { layerTree } from './layer-tree';

const options = { levelGap: 10, leaf: 4, row: 3 };
const ids = ['a', 'a.x', 'a.y', 'a.x::f', 'a.x::g', 'b', 'b.z'];

describe('layerTree', () => {
  const places = layerTree(ids, [], options);

  it('puts every level on a row of its own, under its parent', () => {
    expect(places.get('a')!.y).toBe(places.get('b')!.y);
    expect(places.get('a')!.y - places.get('a.x')!.y).toBe(10);
    expect(places.get('b')!.y - places.get('b.z')!.y).toBe(5);
  });

  it('hangs the leaves of a branch that holds nothing else in a column under it', () => {
    const [x, f, g] = ['a.x', 'a.x::f', 'a.x::g'].map((id) => places.get(id)!);
    expect([f.x, g.x]).toEqual([x.x, x.x]);
    expect(x.y - f.y).toBe(5);
    expect(f.y - g.y).toBe(3);
  });

  it('keeps the columns apart and a parent at the middle of its children', () => {
    const [x, y, a] = ['a.x', 'a.y', 'a'].map((id) => places.get(id)!);
    expect(y.x - x.x).toBe(4);
    expect(a.x).toBe((x.x + y.x) / 2);
  });

  it('puts what uses on the left of what is used', () => {
    const forward = layerTree(ids, [{ source: 'b.z', target: 'a.x::f', weight: 3 }], options);
    expect(forward.get('b')!.x).toBeLessThan(forward.get('a')!.x);
    const backward = layerTree(ids, [{ source: 'a.x::f', target: 'b.z', weight: 3 }], options);
    expect(backward.get('a')!.x).toBeLessThan(backward.get('b')!.x);
  });

  it('does not order a node and what it holds', () => {
    expect(layerTree(ids, [{ source: 'a.x', target: 'a.x::g', weight: 9 }], options)).toEqual(places);
  });
});

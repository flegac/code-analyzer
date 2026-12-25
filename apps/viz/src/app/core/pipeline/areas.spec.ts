import { describe, expect, it } from 'vitest';

import { areasOf, betweenItems } from './areas';

/** Two families of seven clusters, each calling the others of its family a lot and the other family once. */
const keys = ['a', 'b'].flatMap((family) => Array.from({ length: 7 }, (_, index) => `${family}${index}`));
const pairs = keys.flatMap((from, i) => keys.slice(i + 1).flatMap((to) => (from[0] === to[0] ? [{ from, to, forward: 50, backward: 0 }] : from === 'a0' && to === 'b0' ? [{ from, to, forward: 1, backward: 0 }] : [])));

describe('areasOf', () => {
  it('groups the clusters that exchange most, biggest cluster first', () => {
    const areas = areasOf(pairs, (key) => (key === 'b3' ? 100 : 1))!;
    expect(areas.map((area) => [...area.members].sort().join(' ')).sort()).toEqual(['a0 a1 a2 a3 a4 a5 a6', 'b0 b1 b2 b3 b4 b5 b6']);
    expect(areas.some((area) => area.members[0] === 'b3')).toBe(true);
  });

  it('leaves a few clusters ungrouped', () => {
    expect(areasOf(pairs.slice(0, 3), () => 1)).toBeNull();
  });

  it('sums the exchanges of a closed area', () => {
    const itemOf = new Map(keys.map((key) => [key, key[0]]));
    expect(betweenItems(pairs, itemOf)).toEqual([{ from: 'a', to: 'b', forward: 1, backward: 0 }]);
  });
});

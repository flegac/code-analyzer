import { describe, expect, it } from 'vitest';

import { neighbourhood } from './focus';

const pairs = [
  { from: 'a', to: 'b', forward: 3, backward: 0 },
  { from: 'a', to: 'c', forward: 0, backward: 9 },
  { from: 'b', to: 'c', forward: 50, backward: 0 },
];

describe('neighbourhood', () => {
  it('tells what a cluster uses from what uses it', () => {
    const found = neighbourhood(pairs, 'a');
    expect([...found.uses]).toEqual(['b']);
    expect([...found.usedBy]).toEqual(['c']);
    expect([...found.lit].sort()).toEqual(['a', 'b', 'c']);
  });

  it('keeps only its own arrows, the strongest first', () => {
    expect(neighbourhood(pairs, 'a').links.map((link) => link.to)).toEqual(['c', 'b']);
    expect(neighbourhood(pairs, 'a', 1).lit.has('b')).toBe(false);
  });
});

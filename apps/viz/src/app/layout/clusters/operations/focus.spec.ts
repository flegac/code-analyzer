import { describe, expect, it } from 'vitest';

import { MAX_STEP_BACK, contextOf, neighbourhood, radiusAround } from './focus';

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

describe('contextOf', () => {
  it('shows a cluster with those it exchanges most with', () => {
    const weak = { from: 'a', to: 'd', forward: 1, backward: 0 };
    expect(contextOf([...pairs, weak], 'a')).toEqual(['c', 'b']);
  });

  const at = (x: number, radius: number) => ({ center: { x, y: 0, z: 0 }, radius });

  it('frames from the middle of the cluster looked at', () => {
    expect(radiusAround(at(0, 8), [at(10, 1), at(-4, 1)])).toBe(11);
    expect(radiusAround(at(0, 2), [])).toBe(2);
  });

  it('does not step back so far that the cluster gets too small', () => {
    expect(radiusAround(at(0, 2), [at(100, 1)])).toBe(2 * MAX_STEP_BACK);
  });
});

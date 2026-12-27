import { describe, expect, it } from 'vitest';

import { clusterLinks, pairKey, showsDetail, substantialLinks } from './cluster-links';

const clusterOf = new Map([['a1', 'A'], ['a2', 'A'], ['b1', 'B'], ['b2', 'B'], ['c1', 'C']]);
const link = (source: string, target: string, weight = 1) => ({ source, target, weight });

describe('clusterLinks', () => {
  it('sums the links between two clusters into one', () => {
    const result = clusterLinks([link('a1', 'b1', 2), link('a2', 'b2', 3)], clusterOf, 10);
    expect(result).toEqual([{ from: 'A', to: 'B', forward: 5, backward: 0 }]);
  });

  it('keeps both ways of a pair in one link, with a weight on each side', () => {
    const result = clusterLinks([link('a1', 'b1', 2), link('b1', 'a2', 4), link('b2', 'a1', 1)], clusterOf, 10);
    expect(result).toEqual([{ from: 'A', to: 'B', forward: 2, backward: 5 }]);
  });

  it('puts the weight on the right side whichever way the pair is met first', () => {
    const result = clusterLinks([link('b1', 'a1', 7)], clusterOf, 10);
    expect(result).toEqual([{ from: 'A', to: 'B', forward: 0, backward: 7 }]);
  });

  it('leaves out links inside a cluster and links of nodes in none', () => {
    expect(clusterLinks([link('a1', 'a2'), link('a1', 'loose'), link('loose', 'b1')], clusterOf, 10)).toEqual([]);
  });

  it('keeps the strongest pairs, strongest first', () => {
    const result = clusterLinks([link('a1', 'b1', 1), link('a1', 'c1', 9), link('b1', 'c1', 5)], clusterOf, 2);
    expect(result.map((pair) => `${pair.from}${pair.to}`)).toEqual(['AC', 'BC']);
  });

  it('keeps a pair it is told to keep, whatever its weight', () => {
    const result = clusterLinks([link('a1', 'b1', 1), link('a1', 'c1', 9)], clusterOf, 1, (a, b) => pairKey(a, b) === pairKey('A', 'B'));
    expect(result.map((pair) => `${pair.from}${pair.to}`).sort()).toEqual(['AB', 'AC']);
  });
});

describe('substantialLinks', () => {
  const pair = (from: string, to: string, forward: number, backward = 0) => ({ from, to, forward, backward });
  const names = (pairs: readonly { from: string; to: string }[]) => pairs.map((p) => `${p.from}${p.to}`);

  it('drops a link with too few uses', () => {
    expect(names(substantialLinks([pair('A', 'B', 4)]))).toEqual([]);
    expect(names(substantialLinks([pair('A', 'B', 3, 2)]))).toEqual(['AB']);
  });

  it('drops a link that is a small part of what both its clusters exchange', () => {
    const pairs = [pair('A', 'B', 5), pair('A', 'C', 100), pair('B', 'D', 100)];
    expect(names(substantialLinks(pairs)).sort()).toEqual(['AC', 'BD']);
  });

  it('keeps a link that matters to the smaller of its two clusters', () => {
    expect(names(substantialLinks([pair('A', 'B', 20), pair('B', 'C', 200)]))).toEqual(['AB', 'BC']);
  });

  it('keeps a pair it is told to keep, whatever its weight', () => {
    expect(names(substantialLinks([pair('A', 'B', 1)], (a, b) => a === 'A' && b === 'B'))).toEqual(['AB']);
  });
});

describe('showsDetail', () => {
  it('needs both clusters to be checked', () => {
    expect(showsDetail(new Set(['A', 'B']), 'A', 'B')).toBe(true);
    expect(showsDetail(new Set(['A']), 'A', 'B')).toBe(false);
    expect(showsDetail(new Set(), 'A', 'B')).toBe(false);
  });
});

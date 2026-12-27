import { describe, expect, it } from 'vitest';

import { MAJOR_REACH, directionWeight, directionWidth, linkDirections, pairWeights } from './link-direction';

const key = (source: string, target: string) => `${source}>${target}`;
const clusterOf = new Map([['a1', 'A'], ['a2', 'A'], ['b1', 'B'], ['b2', 'B'], ['a3', 'A.x'], ['b3', 'B']]);
const parentOf = new Map<string, string | null>([['A', null], ['B', null], ['A.x', 'A']]);
const use = (source: string, target: string, weight = 1) => ({ source, target, weight });

describe('linkDirections', () => {
  it('gives the major way to the side most uses go', () => {
    const found = linkDirections([use('a1', 'b1', 3), use('a2', 'b2', 3), use('b1', 'a1', 2)], clusterOf, parentOf, key);
    expect(found.get('a1>b1')).toEqual({ major: true, share: 0.75 });
    expect(found.get('b1>a1')).toEqual({ major: false, share: 0.25 });
  });

  it('settles an even split the same way every time: the way from the cluster sorting first', () => {
    const found = linkDirections([use('b1', 'a1'), use('a1', 'b1')], clusterOf, parentOf, key);
    expect(found.get('a1>b1')?.major).toBe(true);
    expect(found.get('b1>a1')?.major).toBe(false);
  });

  it('compares the sub-clusters side by side, whatever the depth of the nodes', () => {
    const found = linkDirections([use('a3', 'b3', 2), use('b3', 'a3', 1)], clusterOf, parentOf, key);
    expect(found.get('a3>b3')).toEqual({ major: true, share: 2 / 3 });
  });

  it('gives no major way between two clusters when `skip` says one holds the other', () => {
    const skip = (a: string, b: string) => [a, b].sort().join() === 'A,B';
    expect(linkDirections([use('a1', 'b1', 3), use('b1', 'a1', 1)], clusterOf, parentOf, key, skip).size).toBe(0);
  });

  it('leaves out the uses inside a cluster', () => {
    expect(linkDirections([use('a1', 'a2')], clusterOf, parentOf, key).size).toBe(0);
  });
});

describe('directionWeight', () => {
  it('is green for the major way and red for the minor one, from full to just apart at an even split', () => {
    expect(directionWeight({ major: true, share: 1 })).toBe(0);
    expect(directionWeight({ major: false, share: 0 })).toBe(1);
    expect(directionWeight({ major: true, share: 0.5 })).toBeCloseTo(MAJOR_REACH);
    expect(directionWeight({ major: false, share: 0.5 })).toBeCloseTo(1 - MAJOR_REACH);
  });
});

describe('directionWidth', () => {
  it('draws the minor way wider, the most when it is rare, and the major way as usual', () => {
    expect(directionWidth({ major: true, share: 0.9 })).toBe(1);
    expect(directionWidth({ major: false, share: 0.5 })).toBeCloseTo(1.5);
    expect(directionWidth({ major: false, share: 0.02 })).toBeGreaterThan(directionWidth({ major: false, share: 0.3 }));
    expect(directionWidth({ major: false, share: 0 })).toBe(5);
  });
});

describe('pairWeights', () => {
  it('gives the way with more uses the green side and the other one the red side', () => {
    const { forward, backward } = pairWeights(9, 1);
    expect(forward).toBeLessThan(0.1);
    expect(backward).toBeGreaterThan(0.9);
  });

  it('keeps the two ways apart at an even split, the way from the first cluster being the major one', () => {
    const { forward, backward } = pairWeights(4, 4);
    expect(forward).toBeCloseTo(MAJOR_REACH);
    expect(backward).toBeCloseTo(1 - MAJOR_REACH);
  });
});

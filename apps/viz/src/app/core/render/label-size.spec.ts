import { describe, expect, it } from 'vitest';

import { CLUSTER_NAME_SHARE, logPosition, screenShare, shareAt } from './label-size';

describe('label size', () => {
  it('puts the smallest at the bottom of the range and the biggest at the top', () => {
    expect(logPosition(10, 10, 1000)).toBe(0);
    expect(logPosition(1000, 10, 1000)).toBe(1);
    expect(logPosition(100, 10, 1000)).toBeCloseTo(0.5);
  });

  it('keeps what is out of range at its ends', () => {
    expect(logPosition(1, 10, 1000)).toBe(0);
    expect(logPosition(1e6, 10, 1000)).toBe(1);
  });

  it('takes the middle when every cluster has the same size', () => {
    expect(logPosition(50, 50, 50)).toBe(0.5);
  });

  it('keeps the sizes of the names within a narrow range that still tells the importance', () => {
    const small = shareAt(0, CLUSTER_NAME_SHARE);
    const big = shareAt(1, CLUSTER_NAME_SHARE);
    expect(big).toBeGreaterThan(small);
    expect(big / small).toBeLessThan(2);
    expect(big / small).toBeGreaterThan(1.3);
  });
});

describe('screenShare', () => {
  it('halves when the name is twice as far, so that it keeps its size in the scene', () => {
    expect(screenShare(2, 20, 1)).toBeCloseTo(screenShare(2, 10, 1) / 2);
  });
});

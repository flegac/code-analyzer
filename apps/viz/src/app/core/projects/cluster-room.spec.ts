import { describe, expect, it } from 'vitest';

import { MAX_ROOM_GROWTH, ROOMY_RADIUS, roomBetween } from './cluster-room';

describe('roomBetween', () => {
  it('keeps the gap between small clusters', () => {
    expect(roomBetween([3, 5, 4], 1.5, 1)).toBe(1.5);
  });

  it('widens it with the size of the clusters, up to a limit', () => {
    expect(roomBetween([2 * ROOMY_RADIUS, 2 * ROOMY_RADIUS], 1.5, 1)).toBeCloseTo(3);
    expect(roomBetween([1e6, 1e6], 1.5, 1)).toBeCloseTo(1.5 * MAX_ROOM_GROWTH);
  });

  it('keeps the gap around a lone cluster', () => {
    expect(roomBetween([500], 1.5, 1)).toBe(1.5);
  });
});

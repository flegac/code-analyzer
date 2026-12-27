import { describe, expect, it } from 'vitest';

import { MAX_ROOM_GROWTH, MAX_ROOM_SHARE, ROOMY_RADIUS, roomBetween } from './cluster-room';

describe('roomBetween', () => {
  it('keeps the gap between small clusters', () => {
    expect(roomBetween([3, 5, 4], 1.5, 1)).toBe(1.5);
  });

  it('widens it with the size of the clusters, up to a limit', () => {
    expect(roomBetween([200, 200], 1.5, 10)).toBeCloseTo(3);
    expect(roomBetween([1e6, 1e6], 1.5, 1)).toBeCloseTo(1.5 * MAX_ROOM_GROWTH);
  });

  it('never makes it a big share of the clusters it parts', () => {
    expect(roomBetween([2 * ROOMY_RADIUS, 2 * ROOMY_RADIUS], 1.5, 1)).toBeCloseTo(MAX_ROOM_SHARE * 2 * ROOMY_RADIUS);
  });

  it('keeps the gap around a lone cluster', () => {
    expect(roomBetween([500], 1.5, 1)).toBe(1.5);
  });
});

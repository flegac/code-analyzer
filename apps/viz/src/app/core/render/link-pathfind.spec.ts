import { describe, expect, it } from 'vitest';

import { findPath } from './link-pathfind';

describe('findPath', () => {
  const from = { x: 0, y: 0, sx: 1, sy: 0 };
  const to = { x: 100, y: 0, sx: -1, sy: 0 };

  it('goes straight when nothing is in the way', () => {
    const way = findPath(from, to, [], 2, 6, 5)!;
    expect(way.xs).toEqual([0, 100]);
    expect(way.ys).toEqual([0, 0]);
  });

  it('goes round a wall by as few turns as it can, crossing nothing', () => {
    const wall = { x0: 40, y0: -30, x1: 60, y1: 30 };
    const way = findPath(from, to, [wall], 2, 6, 5)!;
    expect(way).not.toBeNull();
    for (let at = 0; at + 1 < way.xs.length; at++) {
      const [x0, x1, y0, y1] = [Math.min(way.xs[at], way.xs[at + 1]), Math.max(way.xs[at], way.xs[at + 1]), Math.min(way.ys[at], way.ys[at + 1]), Math.max(way.ys[at], way.ys[at + 1])];
      const cuts = x1 > wall.x0 + 1e-6 && x0 < wall.x1 - 1e-6 && y1 > wall.y0 + 1e-6 && y0 < wall.y1 - 1e-6;
      expect(cuts).toBe(false);
    }
    // up, across, down: four corners
    expect(way.xs.length).toBe(6);
  });

  it('gives up when it would need more turns than it may have, or when it is walled in', () => {
    expect(findPath(from, to, [{ x0: 40, y0: -30, x1: 60, y1: 30 }], 2, 6, 1)).toBeNull();
    expect(findPath(from, to, [{ x0: 1, y0: -1000, x1: 99, y1: -0.5 }, { x0: 1, y0: 0.5, x1: 99, y1: 1000 }, { x0: 40, y0: -1, x1: 60, y1: 1 }], 2, 6, 5)).toBeNull();
  });
});

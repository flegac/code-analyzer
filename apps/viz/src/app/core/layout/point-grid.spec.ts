import { describe, expect, it } from 'vitest';

import { PointGrid } from './point-grid';

describe('PointGrid', () => {
  it('finds a point closer than the distance, across cells and on negative sides', () => {
    const grid = new PointGrid(2);
    grid.add({ x: -0.5, y: 0, z: 0 });
    expect(grid.anyCloser({ x: 1.2, y: 0, z: 0 }, 2)).toBe(true);
    expect(grid.anyCloser({ x: 1.5, y: 0, z: 0 }, 2)).toBe(false);
    expect(grid.anyCloser({ x: -2.4, y: 0, z: 0 }, 2)).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';

import { rowWindow } from './window';

describe('rowWindow', () => {
  it('draws the visible rows plus the overscan', () => {
    expect(rowWindow(0, 100, 10, 1000, 2)).toEqual({ from: 0, to: 12, before: 0, after: 9880 });
    expect(rowWindow(500, 100, 10, 1000, 2)).toEqual({ from: 48, to: 62, before: 480, after: 9380 });
  });

  it('stays inside the rows', () => {
    const window = rowWindow(100000, 100, 10, 20, 2);
    expect(window.to).toBe(20);
    expect(window.from).toBeLessThanOrEqual(20);
    expect(rowWindow(0, 100, 10, 0)).toEqual({ from: 0, to: 0, before: 0, after: 0 });
  });
});

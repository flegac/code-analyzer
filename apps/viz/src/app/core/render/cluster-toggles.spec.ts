import { describe, expect, it } from 'vitest';

import { cardToggle } from './cluster-toggles';

describe('cardToggle', () => {
  it('sits inside the title band of a folded card, on its right', () => {
    const toggle = cardToggle('hub_customer', { x: 10, y: 20, z: 3 }, { width: 30, height: 12 }, 1.6, 2);
    expect(toggle.cluster).toBe('hub_customer');
    expect(toggle.sign).toBe('+');
    // the band runs from y=26.4 to y=28: the button stays in it, near the right edge
    expect(toggle.center.y).toBeGreaterThan(20 + 12 / 2 - 1.6);
    expect(toggle.center.y).toBeLessThan(20 + 12 / 2);
    expect(toggle.center.x).toBeGreaterThan(10 + 30 / 2 - toggle.size);
    expect(toggle.center.x).toBeLessThan(10 + 30 / 2);
    expect(toggle.size).toBeLessThanOrEqual(2 * 2);
  });
});

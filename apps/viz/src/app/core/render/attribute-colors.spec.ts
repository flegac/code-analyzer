import chroma from 'chroma-js';
import { describe, expect, it } from 'vitest';

import { VAULT_COLORS, colorsByValue, satelliteColor } from './attribute-colors';

describe('colorsByValue', () => {
  it('runs numbers from green to red', () => {
    const [low, middle, high] = colorsByValue([0, 5, 10]);
    expect(low).toBe('#2ecc71');
    expect(high).toBe('#e74c3c');
    expect(middle).not.toBe(low);
    expect(middle).not.toBe(high);
  });

  it('gives the same colour to the same text and different ones to different texts', () => {
    const [a1, b, a2] = colorsByValue(['cycle', 'unused', 'cycle']);
    expect(a1).toBe(a2);
    expect(a1).not.toBe(b);
  });

  it('leaves the nodes without a value uncoloured', () => {
    expect(colorsByValue([1, null, 3])[1]).toBeNull();
    expect(colorsByValue(['x', undefined])[1]).toBeNull();
  });

  it('copes with a single value or none', () => {
    expect(colorsByValue([4, 4])).toHaveLength(2);
    expect(colorsByValue([])).toEqual([]);
    expect(colorsByValue([null])).toEqual([null]);
  });
});

describe('satelliteColor', () => {
  it('is the colour of the anchor, a little lighter', () => {
    for (const kind of ['hub', 'link']) {
      const base = VAULT_COLORS[kind];
      const lighter = satelliteColor(base);
      expect(chroma(lighter).luminance()).toBeGreaterThan(chroma(base).luminance());
      expect(lighter).not.toBe(base);
    }
  });
});

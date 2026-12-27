import chroma from 'chroma-js';
import { describe, expect, it } from 'vitest';

import { BOX_COLORS, VAULT_COLORS, VAULT_LAYER_COLORS, boxColors, colorsByValue, faintLinkColor, satelliteColor, vaultLayerColor } from './attribute-colors';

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

describe('the colour of a Data Vault layer', () => {
  it('runs from landing to mart, with the beside zones apart from the flow', () => {
    const flow = ['Landing', 'Staging', 'Raw Vault', 'Business Vault', 'Information Mart'] as const;
    const colors = flow.map((layer) => VAULT_LAYER_COLORS[layer]);
    expect(new Set(colors).size).toBe(flow.length);
    expect(VAULT_LAYER_COLORS.Reference).not.toBe(VAULT_LAYER_COLORS.Other);
    expect(VAULT_LAYER_COLORS.Reference).not.toBe(colors[colors.length - 1]);
    expect(VAULT_LAYER_COLORS.Other).not.toBe(colors[0]);
  });

  it('knows the layers of the tables and leaves the others alone', () => {
    expect(vaultLayerColor('Raw Vault')).toBe(VAULT_LAYER_COLORS['Raw Vault']);
    expect(vaultLayerColor('Other')).toBe(VAULT_LAYER_COLORS.Other);
    expect(vaultLayerColor('unknown')).toBeNull();
    expect(vaultLayerColor(null)).toBeNull();
  });
});

describe('faintLinkColor', () => {
  it('fades towards grey without losing the trace of its layer', () => {
    for (const layer of Object.keys(VAULT_LAYER_COLORS)) {
      const full = vaultLayerColor(layer)!;
      const faint = faintLinkColor(full);
      expect(chroma(faint).get('hsl.s')).toBeLessThan(chroma(full).get('hsl.s'));
      expect(faint).not.toBe(VAULT_COLORS.other);
      expect(faint).not.toBe(full);
    }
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

describe('boxColors', () => {
  it('gives each box a colour of its own, the same whatever order the boxes come in', () => {
    const colors = boxColors(['stock', 'sales', 'audit']);
    expect(new Set(colors.values()).size).toBe(3);
    expect(boxColors(['audit', 'stock', 'sales'])).toEqual(colors);
    // by the order of their names
    expect(colors.get('audit')).toBe(BOX_COLORS[0]);
    expect(colors.get('sales')).toBe(BOX_COLORS[1]);
  });

  it('keeps its colours far apart from one another, and clear on the dark background', () => {
    for (let i = 0; i < BOX_COLORS.length; i++) {
      expect(chroma.contrast(BOX_COLORS[i], '#0b1020')).toBeGreaterThan(4.5);
      for (let j = i + 1; j < BOX_COLORS.length; j++) expect(chroma.deltaE(BOX_COLORS[i], BOX_COLORS[j])).toBeGreaterThan(15);
    }
  });

  it('still has a colour of its own for each box beyond the palette', () => {
    const ids = Array.from({ length: 16 }, (_, at) => `schema_${String(at).padStart(2, '0')}`);
    expect(new Set(boxColors(ids).values()).size).toBe(16);
  });
});

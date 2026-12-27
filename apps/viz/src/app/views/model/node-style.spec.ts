import { describe, expect, it } from 'vitest';

import chroma from 'chroma-js';

import { DEFAULT_TYPES, shadeOf, styleKey, styleKeys, styleOf } from './node-style';

const apart = { data: false, transformations: false, types: false };

describe('node styles', () => {
  it('draws every kind with its own style by default', () => {
    expect(styleKey('method', apart)).toBe('method');
    expect(styleKey('field', apart)).toBe('field');
    expect(styleKeys(apart)).toHaveLength(17);
  });

  it('shares one style between the kinds of a merged group', () => {
    const merge = { data: true, transformations: true, types: false };

    expect(styleKey('method', merge)).toBe('transformation');
    expect(styleKey('function', merge)).toBe('transformation');
    expect(styleKey('constant', merge)).toBe('data');
    expect(styleKey('class', merge)).toBe('class');
    expect(styleKeys(merge)).toEqual(['package', 'module', 'class', 'interface', 'enum', 'data', 'transformation', 'symbol', 'model', 'service', 'schema', 'table', 'view', 'column']);
  });

  it('never merges containers', () => {
    const everything = { data: true, transformations: true, types: true };

    expect(styleKey('package', everything)).toBe('package');
    expect(styleKey('module', everything)).toBe('module');
    expect(styleKey('symbol', everything)).toBe('symbol');
  });

  it('finds the style of a merged group, with a fallback for missing ones', () => {
    const merged = { ...DEFAULT_TYPES, merge: { data: true, transformations: false, types: false } };

    expect(styleOf(merged, 'variable')).toEqual(DEFAULT_TYPES.styles['data']);
    expect(styleOf({ ...merged, styles: {} }, 'method')).toEqual(DEFAULT_TYPES.styles['method']);
  });
});

describe('shadeOf', () => {
  const base = '#4f8cff';

  it('keeps the hue of the cluster and gives each kind a lightness of its own', () => {
    const lightness = (key: string) => chroma(shadeOf(base, key)).get('oklch.l');
    expect(lightness('field')).toBeGreaterThan(lightness('method'));
    expect(Math.abs(chroma(shadeOf(base, 'field')).get('oklch.h') - chroma(base).get('oklch.h'))).toBeLessThan(25);
  });

  it('keeps any cluster colour readable', () => {
    for (const colour of ['#ffffff', '#000000', '#ffd54f']) {
      const lightness = chroma(shadeOf(colour, 'field')).get('oklch.l');
      expect(lightness).toBeGreaterThanOrEqual(0.29);
      expect(lightness).toBeLessThanOrEqual(0.91);
    }
  });
});

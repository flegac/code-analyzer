import { describe, expect, it } from 'vitest';

import { DEFAULT_TYPES, styleKey, styleKeys, styleOf } from './node-style';

const apart = { data: false, transformations: false, types: false };

describe('node styles', () => {
  it('draws every kind with its own style by default', () => {
    expect(styleKey('method', apart)).toBe('method');
    expect(styleKey('field', apart)).toBe('field');
    expect(styleKeys(apart)).toHaveLength(11);
  });

  it('shares one style between the kinds of a merged group', () => {
    const merge = { data: true, transformations: true, types: false };

    expect(styleKey('method', merge)).toBe('transformation');
    expect(styleKey('function', merge)).toBe('transformation');
    expect(styleKey('constant', merge)).toBe('data');
    expect(styleKey('class', merge)).toBe('class');
    expect(styleKeys(merge)).toEqual(['package', 'module', 'class', 'interface', 'enum', 'data', 'transformation', 'symbol']);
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

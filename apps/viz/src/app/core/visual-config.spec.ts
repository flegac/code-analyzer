import { describe, expect, it } from 'vitest';

import { DEFAULT_VISUAL_CONFIG, LAYOUT_OPTIONS, type LayoutAlgorithm, isFlatLayout } from './visual-config';

describe('the default links', () => {
  it('curve instead of following the axes of the screen', () => {
    expect(DEFAULT_VISUAL_CONFIG.links.curve.straight).toBe(false);
    expect(DEFAULT_VISUAL_CONFIG.links.curve.orthogonal).toBe(false);
  });
});

describe('isFlatLayout', () => {
  it('tells the two layouts of a data model from those that use space', () => {
    expect(isFlatLayout('tables')).toBe(true);
    expect(isFlatLayout('vault')).toBe(true);
    expect(isFlatLayout('force')).toBe(false);
    expect(isFlatLayout('structure')).toBe(false);
    expect(isFlatLayout('layers')).toBe(false);
  });

  it('marks every layout option whose label says a plane', () => {
    for (const { value, label } of LAYOUT_OPTIONS) expect(isFlatLayout(value as LayoutAlgorithm)).toBe(/in a plane/i.test(label));
  });
});

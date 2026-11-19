import { describe, expect, it } from 'vitest';

import { LAYOUT_OPTIONS, type LayoutAlgorithm, isFlatLayout } from './visual-config';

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

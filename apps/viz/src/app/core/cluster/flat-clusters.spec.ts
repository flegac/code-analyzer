import { describe, expect, it } from 'vitest';

import { isFlat, projectFlatKey, withFlat } from './flat-clusters';

describe('flat clusters', () => {
  it('follows the global setting until a cluster is set', () => {
    expect(isFlat({}, 'a', true)).toBe(true);
    expect(isFlat(withFlat({}, 'a', false), 'a', true)).toBe(false);
    expect(isFlat(withFlat({}, 'a', false), 'b', true)).toBe(true);
  });

  it('keeps project boxes apart from clusters of the same name', () => {
    const overrides = withFlat({}, projectFlatKey('viz'), false);
    expect(isFlat(overrides, 'viz', true)).toBe(true);
    expect(isFlat(overrides, projectFlatKey('viz'), true)).toBe(false);
  });
});

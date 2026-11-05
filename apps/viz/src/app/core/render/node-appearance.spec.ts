import { describe, expect, it } from 'vitest';

import { isReached } from './node-appearance';

describe('isReached', () => {
  it('draws a node a relation reaches', () => {
    expect(isReached({ relation: 1, hierarchy: 0 }, false)).toBe(true);
  });

  it('draws a node only the hierarchy reaches while the hierarchy links are drawn', () => {
    expect(isReached({ relation: 0, hierarchy: 2 }, true)).toBe(true);
    expect(isReached({ relation: 0, hierarchy: 2 }, false)).toBe(false);
  });

  it('leaves out a node nothing reaches', () => {
    expect(isReached({ relation: 0, hierarchy: 0 }, true)).toBe(false);
  });
});

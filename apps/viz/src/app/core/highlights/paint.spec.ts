import { describe, expect, it } from 'vitest';

import { paintedWeight } from './highlight';

describe('the weight a node is coloured with', () => {
  it('is the one of the highlight for a card with nothing away', () => {
    expect([paintedWeight(0, 1), paintedWeight(null, 0.5), paintedWeight(0.3, 1)]).toEqual([1, 0.5, 0.3]);
  });
});

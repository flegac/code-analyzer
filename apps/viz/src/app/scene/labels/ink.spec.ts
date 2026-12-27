import { describe, expect, it } from 'vitest';

import { DARK_INK, inkOn, LIGHT_INK } from './ink';

describe('inkOn', () => {
  it('writes light on a deep colour and dark on a pale one', () => {
    expect(['#c000d0', '#1b2440', '#e879f9', '#e6edf3'].map(inkOn)).toEqual([LIGHT_INK, LIGHT_INK, DARK_INK, DARK_INK]);
  });
});

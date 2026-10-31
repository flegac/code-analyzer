import { describe, expect, it } from 'vitest';

import { offsetOfByteColumn } from './byte-column';

describe('offsetOfByteColumn', () => {
  it('is the column itself for ASCII text', () => {
    expect(offsetOfByteColumn('let value = 1;', 4)).toBe(4);
  });

  it('counts accents and emoji by their UTF-8 size', () => {
    expect(offsetOfByteColumn('é = 1', 3)).toBe(2);
    expect(offsetOfByteColumn('😀 = 1', 5)).toBe(3);
  });

  it('stops at the end of the line', () => {
    expect(offsetOfByteColumn('ab', 99)).toBe(2);
    expect(offsetOfByteColumn('', 3)).toBe(0);
  });
});

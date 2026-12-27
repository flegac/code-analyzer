import { describe, expect, it } from 'vitest';

import { diffFrom } from './diff';

describe('diffFrom', () => {
  it('keeps only what differs, at any depth', () => {
    const base = { a: 1, nested: { b: 2, c: [1, 2] }, other: 'x' };
    const value = { a: 1, nested: { b: 3, c: [1, 2] }, other: 'x' };
    expect(diffFrom(value, base)).toEqual({ nested: { b: 3 } });
  });

  it('is undefined when nothing differs', () => {
    expect(diffFrom({ a: { b: 1 } }, { a: { b: 1 } })).toBeUndefined();
  });

  it('replaces arrays and null whole', () => {
    expect(diffFrom({ list: [1, 3], size: null as string | null }, { list: [1, 2], size: 'uses' as string | null })).toEqual({
      list: [1, 3],
      size: null,
    });
  });
});

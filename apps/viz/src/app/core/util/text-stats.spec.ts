import { describe, expect, it } from 'vitest';

import { textStats } from './text-stats';

describe('textStats', () => {
  it('counts the lines, the characters and about the tokens', () => {
    expect(textStats('abcd\nefgh\n')).toEqual({ lines: 2, characters: 10, tokens: 3 });
  });

  it('counts a last line without a line break', () => {
    expect(textStats('a\nb').lines).toBe(2);
  });

  it('has nothing in an empty text', () => {
    expect(textStats('')).toEqual({ lines: 0, characters: 0, tokens: 0 });
  });
});

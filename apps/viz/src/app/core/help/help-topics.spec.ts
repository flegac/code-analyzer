import { describe, expect, it } from 'vitest';

import { HELP } from './help-topics';

describe('help topics', () => {
  it('each have a title and something to read', () => {
    const thin = Object.entries(HELP).filter(([, { title, paragraphs }]) => title.length <= 2 || paragraphs.length === 0 || paragraphs.some((paragraph) => paragraph.length <= 20));

    expect(thin.map(([id]) => id)).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';

import { languageOf } from './file-language';

describe('languageOf', () => {
  it('reads the extension', () => {
    expect(languageOf('src/main.rs')).toBe('rust');
    expect(languageOf('README')).toBeNull();
  });
});

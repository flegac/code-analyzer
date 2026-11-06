import { describe, expect, it } from 'vitest';

import { badgeOf } from './file-badge';

describe('badgeOf', () => {
  it('tells languages apart by extension', () => {
    expect(badgeOf('src/main.rs').label).toBe('rs');
    expect(badgeOf('A.SQL').label).toBe('sql');
  });

  it('has a neutral tag for the others', () => {
    expect(badgeOf('Makefile').label).toBe('·');
  });
});

import { describe, expect, it } from 'vitest';

import { slugOf } from './slug';

describe('slugOf', () => {
  it('makes a file name of words', () => {
    expect(slugOf('  Données & Fonctions! ')).toBe('donnees-fonctions');
  });
});

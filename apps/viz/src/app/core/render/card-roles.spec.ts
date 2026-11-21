import { describe, expect, it } from 'vitest';

import { VAULT_COLORS } from './attribute-colors';
import { CARD_ROLES } from './card-roles';

describe('vault card roles', () => {
  it('gives every kind of vault table the colour of the vault legend', () => {
    for (const kind of ['hub', 'link', 'pit', 'bridge', 'satellite']) {
      expect(CARD_ROLES[kind]?.color).toBe(VAULT_COLORS[kind]);
    }
  });
});

import chroma from 'chroma-js';
import { describe, expect, it } from 'vitest';

import { EDGE_COLORS } from './edge-colors';

const BACKGROUND = '#0b0d14';
const entries = Object.entries(EDGE_COLORS);

describe('EDGE_COLORS', () => {
  it('keeps every pair of kinds far apart in perceived colour (CIEDE2000)', () => {
    for (const [first, a] of entries) {
      for (const [second, b] of entries) {
        if (first < second) expect(chroma.deltaE(a, b), `${first} / ${second}`).toBeGreaterThanOrEqual(18);
      }
    }
  });

  it('stands out from the dark background', () => {
    for (const [kind, color] of entries) expect(chroma.contrast(color, BACKGROUND), kind).toBeGreaterThanOrEqual(3.5);
  });
});

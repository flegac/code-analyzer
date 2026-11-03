import chroma from 'chroma-js';
import { describe, expect, it } from 'vitest';

import { MIN_CONTRAST, legible } from './contrast';

describe('legible', () => {
  it('puts dark text on a light background and light text on a dark one', () => {
    expect(legible('#a6cee3').text).toBe('#14161c');
    expect(legible('#1b2a4a').text).toBe('#ffffff');
  });

  it('keeps a background that already reads as it is', () => {
    expect(legible('#1b2a4a').fill).toBe('#1b2a4a');
  });

  it('always reaches the contrast asked, whatever the colour', () => {
    for (let hue = 0; hue < 360; hue += 15) {
      for (const lightness of [0.2, 0.4, 0.5, 0.6, 0.8]) {
        const { fill, text } = legible(chroma.hsl(hue, 0.7, lightness).hex());
        expect(chroma.contrast(fill, text), `${hue} ${lightness}`).toBeGreaterThanOrEqual(MIN_CONTRAST);
      }
    }
  });

  it('changes a mid-tone background only as much as it takes', () => {
    const original = chroma('#7f8c9a');
    const { fill } = legible('#7f8c9a');

    expect(chroma.deltaE(original, fill)).toBeLessThan(40);
  });
});

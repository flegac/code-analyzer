import chroma from 'chroma-js';

const LIGHT_TEXT = '#ffffff';
const DARK_TEXT = '#14161c';
/** WCAG contrast for normal text. */
export const MIN_CONTRAST = 4.5;
const MAX_STEPS = 12;

export interface Legible {
  fill: string;
  text: string;
}

/**
 * A background and a text colour that read together: the text is black or white, whichever contrasts more with `fill`,
 * and the background is darkened (for white text) or lightened (for black text) until the contrast is enough.
 */
export function legible(fill: string, minContrast = MIN_CONTRAST): Legible {
  let background = chroma(fill);
  const text = chroma.contrast(background, LIGHT_TEXT) >= chroma.contrast(background, DARK_TEXT) ? LIGHT_TEXT : DARK_TEXT;
  for (let step = 0; step < MAX_STEPS && chroma.contrast(background, text) < minContrast; step++) {
    background = text === LIGHT_TEXT ? background.darken(0.25) : background.brighten(0.25);
  }
  return { fill: background.hex(), text };
}

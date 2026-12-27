/** The colour of a text written on a colour: the darker or the lighter one, whichever stands out more. */

import * as THREE from 'three';

export const DARK_INK = '#0d1117';
export const LIGHT_INK = '#ffffff';

export function inkOn(fill: string): string {
  const { r, g, b } = new THREE.Color(fill);
  // the contrast with either is the same at this luminance
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.19 ? DARK_INK : LIGHT_INK;
}

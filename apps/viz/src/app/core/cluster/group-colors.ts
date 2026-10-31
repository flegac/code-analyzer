import chroma from 'chroma-js';

/** One colour per distinct group, in the order the groups are first met. */
export function groupColors(groups: readonly unknown[]): Map<unknown, string> {
  const distinct = [...new Set(groups)];
  const palette = chroma.scale('Paired').mode('lch').colors(Math.max(distinct.length, 1));
  return new Map(distinct.map((group, index) => [group, palette[index]]));
}

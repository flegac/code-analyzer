import chroma from 'chroma-js';

/** Green (low) to red (high): the values of a number, from fine to worrying. */
export const HEAT = ['#2ecc71', '#f1c40f', '#e74c3c'];

/** Where a node stands in the flow of data: blue where it starts, through teal, to yellow where it ends. Not a verdict, so not green to red. */
export const FLOW = ['#4f8cff', '#2ec4b6', '#ffd166'];

/** Attributes that are not worse as they grow: they have a palette of their own. */
const PALETTES: Readonly<Record<string, readonly string[]>> = { stage: FLOW };

/** The colours of a Data Vault, as it is usually drawn: hubs blue, links red, satellites yellow, the rest grey. */
export const VAULT_COLORS: Readonly<Record<string, string>> = { hub: '#4f8cff', link: '#ff5c7a', pit: '#a78bfa', bridge: '#f59e0b', satellite: '#ffd166', other: '#7f8c9a' };

export { VAULT_LAYER_COLORS, vaultLayerColor } from '../../graph/model/vault';

/**
 * The colours of the boxes of a data model (its schemas), in the order of their names: ten far apart from one another
 * (a CIEDE2000 difference of 15 at least) and all clear on the dark background, each next one far from the last.
 */
export const BOX_COLORS = ['#4f8cff', '#ff6b6b', '#51cf66', '#ffd43b', '#cc5de8', '#22d3ee', '#ff922b', '#f4e4c1', '#a9743b', '#f783ac'] as const;

/**
 * A colour for each box (`ids`), by the order of their names, so that a box keeps its colour from one opening to the
 * next: those of `BOX_COLORS`, then hues a golden angle apart beyond them.
 */
export function boxColors(ids: readonly string[]): Map<string, string> {
  const sorted = [...new Set(ids)].sort((a, b) => a.localeCompare(b));
  return new Map(sorted.map((id, at) => [id, at < BOX_COLORS.length ? BOX_COLORS[at] : chroma.hsl((at * 137.508) % 360, 0.7, 0.62).hex()] as const));
}

/** A satellite is its hub or its link, lightened, so the tables of a cluster are told apart at a glance. */
export const satelliteColor = (anchorColor: string): string => chroma(anchorColor).mix('#ffffff', 0.4).hex();

/** A link to a table beside the vault, faded towards grey but still tinged with the colour of the layer it leaves. */
export const faintLinkColor = (color: string): string => chroma(color).desaturate(0.7).mix(VAULT_COLORS.other, 0.35).hex();

/** Attributes whose values each have a colour of their own, the same whatever the graph. */
const FIXED: Readonly<Record<string, Readonly<Record<string, string>>>> = { vault: VAULT_COLORS };

/**
 * One colour per value, `null` where a node has no value: numbers are spread from green to red between
 * the smallest and the largest, anything else gets a colour per distinct value.
 */
export function colorsByValue(values: readonly unknown[], attribute?: string): (string | null)[] {
  const fixed = attribute ? FIXED[attribute] : undefined;
  if (fixed) return values.map((value) => (value === null || value === undefined ? null : (fixed[String(value)] ?? null)));
  const present = values.filter((value) => value !== null && value !== undefined);
  if (present.length > 0 && present.every((value) => typeof value === 'number')) return heat(values, (attribute && PALETTES[attribute]) || HEAT);
  return categories(values, present);
}

function heat(values: readonly unknown[], palette: readonly string[]): (string | null)[] {
  const numbers = values.filter((value): value is number => typeof value === 'number');
  const low = Math.min(...numbers);
  const high = Math.max(...numbers);
  const scale = chroma.scale([...palette]).mode('lab').domain([low, high > low ? high : low + 1]);
  return values.map((value) => (typeof value === 'number' ? scale(value).hex() : null));
}

function categories(values: readonly unknown[], present: readonly unknown[]): (string | null)[] {
  const distinct = [...new Set(present.map(String))].sort();
  const palette = chroma.scale('Paired').mode('lch').colors(Math.max(distinct.length, 1));
  const colorOf = new Map(distinct.map((value, index) => [value, palette[index]]));
  return values.map((value) => (value === null || value === undefined ? null : (colorOf.get(String(value)) ?? null)));
}

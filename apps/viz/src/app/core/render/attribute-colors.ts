import chroma from 'chroma-js';

/** Green (low) to red (high): the values of a number, from fine to worrying. */
export const HEAT = ['#2ecc71', '#f1c40f', '#e74c3c'];

/** Where a node stands in the flow of data: blue where it starts, through teal, to yellow where it ends. Not a verdict, so not green to red. */
export const FLOW = ['#4f8cff', '#2ec4b6', '#ffd166'];

/** Attributes that are not worse as they grow: they have a palette of their own. */
const PALETTES: Readonly<Record<string, readonly string[]>> = { stage: FLOW };

/** The colours of a Data Vault, as it is usually drawn: hubs blue, links red, satellites yellow, the rest grey. */
export const VAULT_COLORS: Readonly<Record<string, string>> = { hub: '#4f8cff', link: '#ff5c7a', pit: '#a78bfa', bridge: '#f59e0b', satellite: '#ffd166', other: '#7f8c9a' };

/** A satellite is its hub or its link, lightened, so the tables of a cluster are told apart at a glance. */
export const satelliteColor = (anchorColor: string): string => chroma(anchorColor).mix('#ffffff', 0.4).hex();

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

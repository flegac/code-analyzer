/** Names listed in a section of a card; the others are counted. */
export const CARD_LINES = 12;

/** Height of a line of a card, in node radii. */
export const CARD_LINE_IN_RADII = 0.6;

/** Separates the names held by a card in its `dataNames`, `dataIds`, `operationNames` and `operationIds` attributes. */
export const NAME_SEPARATOR = '\n';

/** The kinds drawn as a card: the data of a cluster, its operations. */
export const CLUSTER_CARD_KINDS: ReadonlySet<string> = new Set(['model', 'service']);

/** The short name of a node: `a.m::Class/field` is `field`. */
export const dataName = (id: string): string => id.split(/::|\//).pop()?.split('.').pop() ?? id;

/** The way an operation is listed in a card. */
export const operationName = (id: string): string => `${dataName(id)}()`;

/** The pixels of a card, shared by the drawing and by the estimate of its size that the layout works with. */
export const CARD_PX = { line: 22, stereotype: 16, pad: 12, char: 9, section: 8, titleLine: 27, titleChar: 11 } as const;

/** Rows a section lists for `total` names: at most `CARD_LINES`, then one row counting the others. */
export const sectionRows = (total: number): number => (total === 0 ? 0 : Math.min(total, CARD_LINES) + (total > CARD_LINES ? 1 : 0));

/** Size of a card in pixels: the header (name, and the stereotype above it), then one block per section of rows. */
export function cardPixels(widestChars: number, sections: readonly number[], stereotype: boolean, titleChars = 0): { width: number; height: number } {
  const header = CARD_PX.titleLine + 4 + (stereotype ? CARD_PX.stereotype : 0);
  const body = sections.filter((rows) => rows > 0).reduce((sum, rows) => sum + rows * CARD_PX.line + CARD_PX.section, 0);
  return { width: Math.ceil(Math.max(widestChars * CARD_PX.char, titleChars * CARD_PX.titleChar) + 2 * CARD_PX.pad), height: header + body + 4 };
}

/** What the layout needs of a card, in node radii: its size. */
export function cardSizeInRadii(widestChars: number, sections: readonly number[], stereotype: boolean, titleChars = 0): { width: number; height: number } {
  const { width, height } = cardPixels(widestChars, sections, stereotype, titleChars);
  const radii = CARD_LINE_IN_RADII / CARD_PX.line;
  return { width: width * radii, height: height * radii };
}

/** A card reduced to the name of what it shows is drawn this much bigger than the text of a full card. */
export const NAME_CARD_SCALE = 1.6;

/** Width of the button that opens a card, and of the one that closes it, in pixels. */
export const CARD_TOGGLE_PX = 24;

/** Size in pixels of a card showing a name alone, with its button when there is more to show. */
export const nameCardPixels = (titleChars: number, expandable: boolean): { width: number; height: number } => ({
  width: Math.ceil(titleChars * CARD_PX.titleChar + 2 * CARD_PX.pad + (expandable ? CARD_TOGGLE_PX : 0)),
  height: CARD_PX.titleLine + 8,
});

/** The same in node radii, as the layout needs it. */
export function nameCardSizeInRadii(titleChars: number, expandable: boolean): { width: number; height: number } {
  const { width, height } = nameCardPixels(titleChars, expandable);
  const radii = (CARD_LINE_IN_RADII / CARD_PX.line) * NAME_CARD_SCALE;
  return { width: width * radii, height: height * radii };
}

/** How far a card reaches from its middle, half its diagonal, in node radii; `null` for a node drawn as a point. */
export function cardReach(node: { read<T>(key: string): T | null }): number | null {
  const width = node.read<number>('cardWidth');
  const height = node.read<number>('cardHeight');
  return width !== null && height !== null ? Math.hypot(width, height) / 2 : null;
}

/** The real home of a member in the code: `a::Class/field` belongs to `a::Class`, `a::function` to the file `a`. */
export function ownerOf(id: string): string {
  const slash = id.lastIndexOf('/');
  if (slash >= 0) return id.slice(0, slash);
  const scope = id.lastIndexOf('::');
  return scope >= 0 ? id.slice(0, scope) : id;
}

/**
 * How far a set of members is from the structure of the code: 0 when all live in the same class or file (the card
 * is that of a real one), up to nearly 1 when each comes from another. `away` are the members not of the main home.
 */
export function displacementOf(ids: readonly string[]): { weight: number; away: string[] } {
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(ownerOf(id), (counts.get(ownerOf(id)) ?? 0) + 1);
  const home = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  if (!home) return { weight: 0, away: [] };
  return { weight: 1 - home[1] / ids.length, away: ids.filter((id) => ownerOf(id) !== home[0]) };
}

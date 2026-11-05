/** Names listed in a section of a card; the others are counted. */
export const CARD_LINES = 12;

/** Height of a line of a card, in node radii. */
export const CARD_LINE_IN_RADII = 0.4;

/** Separates the names held by a card in its `dataNames`, `dataIds`, `operationNames` and `operationIds` attributes. */
export const NAME_SEPARATOR = '\n';

/** The kinds drawn as a card: the data of a cluster, its operations. */
export const CLUSTER_CARD_KINDS: ReadonlySet<string> = new Set(['model', 'service']);

/** The short name of a node: `a.m::Class/field` is `field`. */
export const dataName = (id: string): string => id.split(/::|\//).pop()?.split('.').pop() ?? id;

/** The way an operation is listed in a card. */
export const operationName = (id: string): string => `${dataName(id)}()`;

/** The pixels of a card, shared by the drawing and by the estimate of its size that the layout works with. */
export const CARD_PX = { line: 22, stereotype: 16, pad: 12, char: 9, section: 8 } as const;

/** Rows a section lists for `total` names: at most `CARD_LINES`, then one row counting the others. */
export const sectionRows = (total: number): number => (total === 0 ? 0 : Math.min(total, CARD_LINES) + (total > CARD_LINES ? 1 : 0));

/** Size of a card in pixels: the header (name, and the stereotype above it), then one block per section of rows. */
export function cardPixels(widestChars: number, sections: readonly number[], stereotype: boolean): { width: number; height: number } {
  const header = CARD_PX.line + 4 + (stereotype ? CARD_PX.stereotype : 0);
  const body = sections.filter((rows) => rows > 0).reduce((sum, rows) => sum + rows * CARD_PX.line + CARD_PX.section, 0);
  return { width: Math.ceil(widestChars * CARD_PX.char + 2 * CARD_PX.pad), height: header + body + 4 };
}

/** What the layout needs of a card, in node radii: its size. */
export function cardSizeInRadii(widestChars: number, sections: readonly number[], stereotype: boolean): { width: number; height: number } {
  const { width, height } = cardPixels(widestChars, sections, stereotype);
  const radii = CARD_LINE_IN_RADII / CARD_PX.line;
  return { width: width * radii, height: height * radii };
}

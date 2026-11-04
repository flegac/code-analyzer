/** Names listed in the card of a data class; the others are counted. */
export const CARD_LINES = 12;

/** Height of a line of a card, in node radii. */
export const CARD_LINE_IN_RADII = 0.4;

/** Separates the names of the data held by a data class in its `dataNames` and `dataIds` attributes. */
export const NAME_SEPARATOR = '\n';

/** The short name of a data node: `a.m::Class/field` is `field`. */
export const dataName = (id: string): string => id.split(/::|\//).pop()?.split('.').pop() ?? id;

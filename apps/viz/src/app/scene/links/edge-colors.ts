/**
 * Link colour of each typed edge kind: the Okabe-Ito palette, chosen so that people with every kind of colour vision tell
 * the colours apart, and kept far apart in perceived colour (see the spec, which measures it) so that two kinds side by
 * side in a dense graph do not blur into one.
 */
/** The colour of a kind of link: a read turned round (`read_by`) keeps the colour of the reads. */
export const edgeColor = (kind: string): string | undefined => EDGE_COLORS[kind === 'read_by' ? 'reads' : kind];

export const EDGE_COLORS: Readonly<Record<string, string>> = {
  writes: '#e69f00',
  reads: '#56b4e9',
  calls: '#009e73',
  imports: '#f0e442',
  extends: '#cc79a7',
  implements: '#d55e00',
  type_of: '#0072b2',
  uses: '#80ffea',
  backs: '#8c3cdd',
  within: '#00ff40',
  along: '#958cf2',
  against: '#cf173f',
};

/** The colours of the references of a data model: the foreign keys the database declares, those read from the names of the columns. */
export const REFERENCE_COLORS = { declared: '#56b4e9', inferred: '#e69f00' } as const;

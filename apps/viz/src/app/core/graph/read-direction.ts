import type { GraphLink } from './graph.model';

/** What a read is called once it is turned round: the data goes to the one that reads it. */
export const READ_BY = 'read_by';

/** Turns the reads round, so that every link of the view goes the way the data does, as the writes already do. */
export const towardsReaders = (link: GraphLink): GraphLink =>
  link.label === 'relation' && link.kind === 'reads' ? { ...link, source: link.target, target: link.source, kind: READ_BY } : link;

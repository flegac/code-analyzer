import { describe, expect, it } from 'vitest';

import type { GraphLink } from './graph.model';
import { READ_BY, towardsReaders } from './read-direction';

describe('towardsReaders', () => {
  it('turns a read round, so that it goes from the data to its reader', () => {
    const link: GraphLink = { source: 'fn', target: 'field', label: 'relation', kind: 'reads', count: 2 };
    expect(towardsReaders(link)).toEqual({ source: 'field', target: 'fn', label: 'relation', kind: READ_BY, count: 2 });
  });

  it('leaves the writes and the other links as they are', () => {
    const write: GraphLink = { source: 'fn', target: 'field', label: 'relation', kind: 'writes' };
    expect(towardsReaders(write)).toBe(write);
  });
});

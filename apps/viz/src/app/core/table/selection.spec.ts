import { describe, expect, it } from 'vitest';

import { clickSelection, toggleAll } from './selection';

const ids = ['a', 'b', 'c', 'd', 'e'];

describe('clickSelection', () => {
  it('replaces the selection by the row', () => {
    expect([...clickSelection(ids, new Set(['a', 'b']), 3, null, 'replace')]).toEqual(['d']);
  });

  it('adds and removes a row when toggling', () => {
    const added = clickSelection(ids, new Set(['a']), 2, 0, 'toggle');
    expect([...added]).toEqual(['a', 'c']);
    expect([...clickSelection(ids, added, 0, 2, 'toggle')]).toEqual(['c']);
  });

  it('extends from the anchor, either way', () => {
    expect([...clickSelection(ids, new Set(['b']), 3, 1, 'range')]).toEqual(['b', 'c', 'd']);
    expect([...clickSelection(ids, new Set(['d']), 1, 3, 'range')].sort()).toEqual(['b', 'c', 'd']);
  });

  it('acts as a plain click for a range without anchor', () => {
    expect([...clickSelection(ids, new Set(), 2, null, 'range')]).toEqual(['c']);
  });

  it('keeps the selection for a row that does not exist', () => {
    expect([...clickSelection(ids, new Set(['a']), 9, null, 'replace')]).toEqual(['a']);
  });
});

describe('toggleAll', () => {
  it('selects all when some are missing', () => {
    expect([...toggleAll(['a', 'b'], new Set(['a', 'z']))].sort()).toEqual(['a', 'b', 'z']);
  });

  it('takes them out when all are selected, keeping the others', () => {
    expect([...toggleAll(['a', 'b'], new Set(['a', 'b', 'z']))]).toEqual(['z']);
  });
});

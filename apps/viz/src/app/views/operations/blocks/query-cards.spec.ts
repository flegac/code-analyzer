import { describe, expect, it } from 'vitest';

import { cardQueries } from './query-cards';
import { graphOf } from '../../../../testing/fixtures';


describe('cardQueries', () => {
  it('turns a statement with text into a card listing its lines', () => {
    const { graph: result, cards } = cardQueries(
      graphOf([
        { id: 'q.sql', kind: 'module', name: 'q.sql', parent: null },
        { id: 'q.sql::Titles', kind: 'function', name: 'Titles', parent: 'q.sql', attrs: { sql: 'query', code: 'SELECT title\nFROM employee' } },
      ]),
    );
    const card = result.nodes[1];
    expect(cards).toBe(1);
    expect(card.attrs).toMatchObject({ stereotype: 'query', title: 'Titles', operationNames: 'SELECT title\nFROM employee', operations: 2 });
    expect(Number(card.attrs?.['cardWidth'])).toBeGreaterThan(0);
  });

  it('leaves other functions and the graph itself untouched', () => {
    const input = graphOf([{ id: 'a', kind: 'function', name: 'a', parent: null }]);
    expect(cardQueries(input)).toEqual({ graph: input, cards: 0 });
  });
});

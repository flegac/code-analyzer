import { describe, expect, it } from 'vitest';
import type { CodeGraph } from '../../../graph/model/code-graph';
import { nameCards } from './name-cards';

describe('nameCards', () => {
  it('gives each card the room of its name, smaller than the card it was', () => {
    const graph = {
      nodes: [
        { id: 'a::Board', kind: 'class', name: 'Board', attrs: { title: 'Board', stereotype: 'class', operationNames: 'reset()\nmove()', cardWidth: 9, cardHeight: 5 } },
        { id: 'a::reset', kind: 'function', name: 'reset', attrs: { title: 'reset(board: Board): void', card: 'line', cardWidth: 14, cardHeight: 1 } },
        { id: 'a', kind: 'module', name: 'a' },
      ],
      edges: [],
    } as unknown as CodeGraph;

    const [board, reset, file] = nameCards(graph).graph.nodes;

    expect(board.attrs).toMatchObject({ title: 'Board', compact: 'name' });
    expect(Number(board.attrs?.['cardHeight'])).toBeLessThan(5);
    expect(reset.attrs?.['title']).toBe('reset');
    expect(Number(reset.attrs?.['cardWidth'])).toBeLessThan(14);
    expect(file).toBe(graph.nodes[2]);
  });
});

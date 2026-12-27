import { describe, expect, it } from 'vitest';
import { type CodeGraph, SCHEMA } from '../../../graph/model/code-graph';
import { lineCards } from './line-cards';

const graph: CodeGraph = {
  schema: SCHEMA,
  meta: { name: 't' },
  nodes: [
    { id: 'a::run', kind: 'function', name: 'run', parent: null, attrs: { signature: 'fn run(x: u8) -> bool' } },
    { id: 'a::LIMIT', kind: 'constant', name: 'LIMIT', parent: null },
    { id: 'a::T', kind: 'class', name: 'T', parent: null, attrs: { stereotype: 'struct' } },
  ],
  edges: [],
};

describe('line cards', () => {
  const { graph: result, cards } = lineCards(graph, new Set(['function', 'constant']));
  const attrs = (id: string) => result.nodes.find((node) => node.id === id)?.attrs;

  it('reads the prototype of a function and falls back on the name', () => {
    expect(attrs('a::run')?.['title']).toBe('fn run(x: u8) -> bool');
    expect(attrs('a::LIMIT')?.['title']).toBe('LIMIT');
    expect(cards).toBe(2);
  });

  it('gives the layout the room of a card', () => {
    expect(Number(attrs('a::run')?.['occupies'])).toBeGreaterThan(0);
    expect(attrs('a::run')?.['card']).toBe('line');
  });

  it('leaves the existing cards alone', () => {
    expect(attrs('a::T')?.['title']).toBeUndefined();
  });
});

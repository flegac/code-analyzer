import { describe, expect, it } from 'vitest';

import { type CodeGraph, type CodeNode, SCHEMA } from './code-graph';
import { isTestNode, splitTests } from './test-nodes';

const node = (id: string, test = false): CodeNode => ({ id, kind: 'function', name: id, ...(test ? { attrs: { test: true } } : {}) });

describe('splitTests', () => {
  const graph: CodeGraph = {
    schema: SCHEMA,
    meta: { name: 't' },
    nodes: [node('a'), node('b'), node('t', true)],
    edges: [
      { source: 'a', target: 'b', kind: 'calls' },
      { source: 't', target: 'a', kind: 'calls' },
    ],
  };

  it('recognises the nodes the parser marked', () => {
    expect(graph.nodes.map(isTestNode)).toEqual([false, false, true]);
  });

  it('leaves the tests, and the links that touch them, out of the rest', () => {
    const { rest, tests } = splitTests(graph);
    expect(rest.nodes.map((n) => n.id)).toEqual(['a', 'b']);
    expect(rest.edges).toHaveLength(1);
    expect(tests.map((n) => n.id)).toEqual(['t']);
  });

  it('gives the graph back when it has no test', () => {
    const plain = { ...graph, nodes: graph.nodes.slice(0, 2) };
    expect(splitTests(plain).rest).toBe(plain);
  });
});

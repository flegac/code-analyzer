import { describe, expect, it } from 'vitest';

import { type CodeEdge, type CodeGraph, type CodeNode, SCHEMA } from '../../../graph/model/code-graph';
import { definitionOf } from '../registry';

const node = (id: string): CodeNode => ({ id, kind: 'class', name: id, parent: null });
const edge = (source: string, target: string, kind: 'type_of' | 'calls' = 'type_of'): CodeEdge => ({ source, target, kind, count: 1 });
const clusterOf = (graph: CodeGraph, id: string) => graph.nodes.find((candidate) => candidate.id === id)?.attrs?.['cluster'];

const graph: CodeGraph = {
  schema: SCHEMA,
  meta: { name: 't' },
  nodes: ['a', 'b', 'c', 'd', 'e', 'alone'].map(node),
  edges: [edge('a', 'b'), edge('b', 'c'), edge('c', 'a'), edge('c', 'd'), edge('e', 'alone', 'calls')],
};

describe('components', () => {
  const output = definitionOf('components')!.apply(graph, { links: 'type_of' });
  const result = 'graph' in output ? output.graph : output;

  it('puts in one cluster everything a chain of the chosen links joins', () => {
    for (const id of ['a', 'b', 'c', 'd']) expect(clusterOf(result, id)).toBe(clusterOf(result, 'a'));
  });

  it('leaves cards joined by another kind of link apart, without a cluster', () => {
    expect(clusterOf(result, 'e')).toBeUndefined();
    expect(clusterOf(result, 'alone')).toBeUndefined();
  });

  it('names the components by decreasing size and drops the old cluster of the others', () => {
    const old: CodeGraph = { ...graph, nodes: graph.nodes.map((n) => ({ ...n, attrs: { cluster: 'old', clusterName: 'old' } })) };
    const applied = definitionOf('components')!.apply(old, { links: 'type_of' });
    const changed = 'graph' in applied ? applied.graph : applied;
    expect(clusterOf(changed, 'a')).toBe('k1');
    expect(clusterOf(changed, 'e')).toBeUndefined();
    expect(changed.nodes.find((n) => n.id === 'e')?.attrs?.['clusterName']).toBeUndefined();
  });

  it('can give single cards their own cluster', () => {
    const applied = definitionOf('components')!.apply(graph, { links: 'type_of', singletons: true });
    const changed = 'graph' in applied ? applied.graph : applied;
    expect(clusterOf(changed, 'alone')).toBe('k2');
    expect(clusterOf(changed, 'e')).toBe('k3');
  });
});

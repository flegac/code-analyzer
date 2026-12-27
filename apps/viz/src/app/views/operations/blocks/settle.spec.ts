import { describe, expect, it } from 'vitest';
import { type CodeEdge, type CodeGraph, type CodeNode, SCHEMA } from '../../../graph/model/code-graph';
import { settleLooseNodes } from './settle';

const node = (id: string, cluster: string): CodeNode => ({ id, kind: 'function', name: id, parent: null, attrs: { cluster, subcluster: `${cluster}.s1` } });
const edge = (source: string, target: string): CodeEdge => ({ source, target, kind: 'calls', count: 1 });

describe('settling loose nodes', () => {
  const graph: CodeGraph = {
    schema: SCHEMA,
    meta: { name: 't' },
    nodes: [node('a', 'c1'), node('b', 'c1'), node('loose', 'c2'), node('p', 'c3'), node('q', 'c4'), node('both', 'c1')],
    edges: [edge('a', 'b'), edge('loose', 'a'), edge('p', 'q'), edge('both', 'a'), edge('both', 'p')],
  };
  const { graph: result, moved } = settleLooseNodes(graph, 3);
  const clusterOf = (id: string) => result.nodes.find((n) => n.id === id)?.attrs?.['cluster'];

  it('moves a node whose only link leads to another cluster', () => {
    expect(clusterOf('loose')).toBe('c1');
  });

  it('keeps the sub-cluster of the cluster it joins', () => {
    expect(result.nodes.find((n) => n.id === 'loose')?.attrs?.['subcluster']).toBe('c1.s1');
  });

  it('puts two nodes linked only to each other together', () => {
    expect(clusterOf('p')).toBe(clusterOf('q'));
  });

  it('leaves a node linked to several clusters where it is', () => {
    expect(clusterOf('both')).toBe('c1');
    expect(moved).toBeGreaterThan(0);
  });
});

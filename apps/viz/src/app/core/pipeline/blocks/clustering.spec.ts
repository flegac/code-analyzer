import { describe, expect, it } from 'vitest';

import { type CodeEdge, type CodeGraph, type CodeNode, type EdgeKind, type NodeKind, SCHEMA } from '../../graph/code-graph';
import { definitionOf } from '../registry';

const node = (id: string, kind: NodeKind = 'function'): CodeNode => ({ id, kind, name: id, parent: null });
const edge = (source: string, target: string, kind: EdgeKind = 'calls'): CodeEdge => ({ source, target, kind, count: 1 });
const clusterOf = (graph: CodeGraph, id: string) => graph.nodes.find((candidate) => candidate.id === id)?.attrs?.['cluster'];

describe('communities', () => {
  const graph: CodeGraph = {
    schema: SCHEMA,
    meta: { name: 't' },
    nodes: [node('pkg', 'package'), node('mod', 'module'), node('a'), node('b'), node('c'), node('d'), node('alone')],
    edges: [
      edge('a', 'b'),
      edge('b', 'a'),
      edge('c', 'd'),
      edge('d', 'c'),
      edge('pkg', 'mod', 'contains'),
      edge('mod', 'a', 'contains'),
      edge('mod', 'b', 'contains'),
      edge('mod', 'c', 'contains'),
    ],
  };
  const output = definitionOf('communities')!.apply(graph, { resolution: 1 });
  const result = 'graph' in output ? output.graph : output;

  it('groups the nodes that use each other', () => {
    expect(clusterOf(result, 'a')).toBe(clusterOf(result, 'b'));
    expect(clusterOf(result, 'a')).not.toBe(clusterOf(result, 'c'));
  });

  it('puts what no link reaches with the cluster of most of its content, all the way up', () => {
    expect(clusterOf(result, 'mod')).toBe(clusterOf(result, 'a'));
    expect(clusterOf(result, 'pkg')).toBe(clusterOf(result, 'a'));
  });

  it('leaves a node with neither links nor content isolated', () => {
    expect(clusterOf(result, 'alone')).toBe('isolated');
  });
});

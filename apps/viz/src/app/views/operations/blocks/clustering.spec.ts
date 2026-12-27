import { describe, expect, it } from 'vitest';

import { type CodeEdge, type CodeGraph, type CodeNode, type EdgeKind, type NodeKind, SCHEMA } from '../../../graph/model/code-graph';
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

describe('communities inside communities', () => {
  const chain = (prefix: string, count: number): CodeNode[] => Array.from({ length: count }, (_, index) => node(`${prefix}${index}`));
  const nodes = [...chain('p', 12), ...chain('q', 12), ...chain('r', 12)];
  const ring = (ids: CodeNode[]): CodeEdge[] => ids.flatMap((from, index) => ids.slice(index + 1).map((to) => edge(from.id, to.id)));
  const graph: CodeGraph = {
    schema: SCHEMA,
    meta: { name: 't' },
    nodes,
    // three tight groups, the first two joined by a few links into one community
    edges: [...ring(nodes.slice(0, 12)), ...ring(nodes.slice(12, 24)), ...ring(nodes.slice(24)), edge('p0', 'q0'), edge('p1', 'q1'), edge('p2', 'q2'), edge('p3', 'q3'), edge('p4', 'q4'), edge('p5', 'q5')],
  };
  const output = definitionOf('communities')!.apply(graph, { resolution: 0.05, subResolution: 1 });
  const result = 'graph' in output ? output.graph : output;
  const sub = (id: string) => result.nodes.find((candidate) => candidate.id === id)?.attrs?.['subcluster'];

  it('names the sub-clusters after their cluster', () => {
    const cluster = result.nodes.find((candidate) => candidate.id === 'p0')?.attrs?.['cluster'];
    expect(String(sub('p0'))).toMatch(new RegExp(`^${cluster}\\.s\\d+$`));
  });

  it('gives the nodes of one tight group the same sub-cluster', () => {
    expect(sub('p0')).toBe(sub('p5'));
  });
});


describe('communities of several sub-projects', () => {
  const inProject = (id: string, project: string): CodeNode => ({ ...node(id), attrs: { project } });
  const graph: CodeGraph = {
    schema: SCHEMA,
    meta: { name: 't' },
    nodes: [inProject('a', 'api'), inProject('b', 'api'), inProject('c', 'web'), inProject('d', 'web')],
    edges: [edge('a', 'b'), edge('b', 'a'), edge('c', 'd'), edge('d', 'c'), edge('c', 'a'), edge('c', 'a'), edge('d', 'b'), edge('d', 'b')],
  };
  const output = definitionOf('communities')!.apply(graph, { resolution: 1 });
  const result = 'graph' in output ? output.graph : output;

  it('never puts nodes of two sub-projects in one cluster, whatever links them', () => {
    expect(clusterOf(result, 'a')).toBe(clusterOf(result, 'b'));
    expect(clusterOf(result, 'c')).toBe(clusterOf(result, 'd'));
    expect(clusterOf(result, 'a')).not.toBe(clusterOf(result, 'c'));
  });
});

describe('isolated nodes of several sub-projects', () => {
  const tagged = (id: string, project: string): CodeNode => ({ ...node(id), attrs: { project } });
  const graph: CodeGraph = { schema: SCHEMA, meta: { name: 't' }, nodes: [tagged('x', 'p1'), tagged('y', 'p2')], edges: [] };
  const output = definitionOf('communities')!.apply(graph, { resolution: 1 });
  const result = 'graph' in output ? output.graph : output;

  it('stay with their own project', () => {
    expect(clusterOf(result, 'x')).toBe('isolated.p1');
    expect(clusterOf(result, 'y')).toBe('isolated.p2');
  });
});

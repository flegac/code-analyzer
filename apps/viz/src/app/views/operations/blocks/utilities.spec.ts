import { describe, expect, it } from 'vitest';

import type { CodeGraph } from '../../../graph/model/code-graph';
import { UTILITY_BLOCKS, isUtilities } from './utilities';

const node = (id: string, cluster: string, kind = 'function', parent: string | null = null) => ({ id, kind, name: id, parent, attrs: { cluster, subcluster: `${cluster}.s1` } });
const call = (source: string, target: string) => ({ source, target, kind: 'calls' });

/** Seven clusters of ten nodes; six of them call a method of `Log` each, two other methods, and one calls `local`. */
const graph = {
  nodes: [
    ...[1, 2, 3, 4, 5, 6, 7].flatMap((cluster) => Array.from({ length: 10 }, (_, index) => node(`n${cluster}_${index}`, `c${cluster}`))),
    node('Log', 'c1', 'class'),
    node('Log.a', 'c1', 'method', 'Log'),
    node('Log.b', 'c1', 'method', 'Log'),
    node('local', 'c1'),
  ],
  edges: [call('n2_0', 'Log.a'), call('n3_0', 'Log.a'), call('n4_0', 'Log.b'), call('n5_0', 'Log.b'), call('n6_0', 'Log.b'), call('n7_0', 'Log.a'), call('n2_0', 'local')],
} as unknown as CodeGraph;

const apply = (input: CodeGraph): CodeGraph['nodes'] => (UTILITY_BLOCKS[0].apply(input, {}) as { graph: CodeGraph }).graph.nodes;
const clusterAfter = (id: string): string => String(apply(graph).find((one) => one.id === id)!.attrs?.['cluster']);

describe('set-aside-utilities', () => {
  it('moves a type many clusters use, counting what uses any of its members', () => {
    for (const id of ['Log', 'Log.a', 'Log.b']) expect(isUtilities(clusterAfter(id))).toBe(true);
    expect(apply(graph).find((one) => one.id === 'Log')!.attrs?.['subcluster']).toBeUndefined();
    expect(clusterAfter('local')).toBe('c1');
  });

  it('does not count the guesses on a name several things have', () => {
    const twin = { ...graph, nodes: [...graph.nodes, node('other', 'c2')].map((one) => (one.id === 'other' || one.id === 'Log.a' || one.id === 'Log.b' ? { ...one, name: 'add' } : one)), edges: graph.edges.map((edge) => ({ ...edge, confidence: 'heuristic' as const })) } as unknown as CodeGraph;
    expect(isUtilities(String(apply(twin).find((one) => one.id === 'Log')!.attrs?.['cluster']))).toBe(false);
  });

  it('leaves a graph of few clusters as it is', () => {
    const small = { ...graph, nodes: graph.nodes.slice(0, 30), edges: [] };
    expect(apply(small)).toEqual(small.nodes);
  });
});

import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode, NodeKind } from '../../graph/code-graph';
import { segregate } from './client-sets';
import { proposeInterfaces } from './interfaces';

const node = (id: string, cluster: string | null, kind: NodeKind = 'function'): CodeNode => ({ id, kind, name: id, parent: null, attrs: cluster === null ? {} : { cluster } });
const call = (source: string, target: string, count = 1): CodeEdge => ({ source, target, kind: 'calls', count });
const graph = (nodes: CodeNode[], edges: CodeEdge[]): CodeGraph =>
  ({ schema: 'code-graph/3', meta: { name: 't', languages: [], root: '.', generator: { name: 't', version: '0' }, generatedAt: '', format: 0 }, nodes, edges }) as CodeGraph;

const options = { memberKinds: new Set(['function']), useKinds: new Set(['calls']), minMembers: 1, onlyInterfaceLinks: false };

// c2 uses a and b of c1, c3 uses b and c; d of c1 is only used inside c1
const nodes = [node('a', 'c1'), node('b', 'c1'), node('c', 'c1'), node('d', 'c1'), node('p', 'c2'), node('q', 'c2'), node('r', 'c3')];
const calls = [call('p', 'a', 2), call('q', 'b'), call('r', 'b', 3), call('r', 'c'), call('a', 'd')];
const g = graph(nodes, calls);

const card = (result: CodeGraph, id: string) => result.nodes.find((candidate) => candidate.id === id);
const link = (result: CodeGraph, source: string, target: string) => result.edges.find((edge) => edge.source === source && edge.target === target);

describe('proposeInterfaces', () => {
  const result = proposeInterfaces(g, options);

  it('splits the members used from outside by the clusters using them, the most used interface first', () => {
    expect(result).toMatchObject({ interfaces: 3, clusters: 1 });
    expect(card(result.graph, 'interface.c1.0')?.attrs).toMatchObject({ stereotype: 'interface', operationIds: 'b', clients: 'cluster c2, cluster c3', cluster: 'c1' });
    expect(card(result.graph, 'interface.c1.1')?.attrs).toMatchObject({ operationIds: 'a', clients: 'cluster c2' });
    expect(card(result.graph, 'interface.c1.2')?.attrs).toMatchObject({ operationIds: 'c', clients: 'cluster c3' });
  });

  it('keeps the members used inside only out of any interface', () => {
    expect(card(result.graph, 'd')).toBeDefined();
    expect(link(result.graph, 'interface.c1.1', 'd')).toMatchObject({ kind: 'backs', count: 1 });
  });

  it('ends every use from outside on its interface, the counts added up', () => {
    expect(link(result.graph, 'r', 'interface.c1.0')).toMatchObject({ kind: 'uses', count: 3 });
    expect(link(result.graph, 'p', 'interface.c1.1')).toMatchObject({ kind: 'uses', count: 2 });
  });

  it('drops the other links when only the interface links are wanted', () => {
    const only = proposeInterfaces(graph(nodes, [...calls, call('p', 'q')]), { ...options, onlyInterfaceLinks: true });
    expect(link(only.graph, 'p', 'q')).toBeUndefined();
  });

  it('leaves a graph without uses across clusters as it is', () => {
    const inside = graph(nodes, [call('a', 'd')]);
    expect(proposeInterfaces(inside, options).graph).toBe(inside);
  });
});

describe('segregate', () => {
  const clients = (...names: string[]) => new Set(names);

  it('groups the members by their exact set of clients', () => {
    const sets = segregate(new Map([['a', clients('x')], ['b', clients('x', 'y')], ['c', clients('y', 'x')]]), 1);
    expect(sets.map((set) => set.members)).toEqual([['a'], ['b', 'c']]);
  });

  it('merges a set too small into the one whose clients overlap the most', () => {
    const uses = new Map([['a', clients('x')], ['b', clients('x', 'y')], ['c', clients('x', 'y')], ['d', clients('z')], ['e', clients('z')]]);
    const sets = segregate(uses, 2);
    expect(sets).toHaveLength(2);
    expect(sets.find((set) => set.members.includes('a'))).toMatchObject({ members: ['b', 'c', 'a'], clients: clients('x', 'y') });
  });
});

import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode, NodeKind } from '../../graph/code-graph';
import { materializeApis } from './cluster-api';

const node = (id: string, kind: NodeKind, cluster: string | null): CodeNode => ({ id, kind, name: id, parent: null, attrs: cluster === null ? {} : { cluster } });
const edge = (source: string, target: string, kind: CodeEdge['kind'], count = 1): CodeEdge => ({ source, target, kind, count });
const graph = (nodes: CodeNode[], edges: CodeEdge[]): CodeGraph =>
  ({ schema: 'code-graph/3', meta: { name: 't', languages: [], root: '.', generator: { name: 't', version: '0' }, generatedAt: '', format: 0 }, nodes, edges }) as CodeGraph;

const options = { memberKinds: new Set(['function', 'field']), useKinds: new Set(['calls', 'reads']), internals: true };

const g = graph(
  [node('a', 'function', 'c1'), node('b', 'function', 'c1'), node('x', 'field', 'c1'), node('p', 'function', 'c2'), node('q', 'function', 'c2'), node('lone', 'function', null)],
  [edge('p', 'a', 'calls', 3), edge('q', 'a', 'calls'), edge('q', 'x', 'reads'), edge('a', 'b', 'calls'), edge('a', 'p', 'calls'), edge('lone', 'a', 'calls')],
);

describe('materializeApis', () => {
  const result = materializeApis(g, options);
  const byId = new Map(result.graph.nodes.map((n) => [n.id, n] as const));

  it('exposes what another cluster uses, the most used first', () => {
    const api = byId.get('api.c1')!;
    expect(api.attrs).toMatchObject({ stereotype: 'api', operationIds: 'a', dataIds: 'x', consumers: 1, surface: 67 });
    expect(byId.get('api.c2')!.attrs).toMatchObject({ operationIds: 'p' });
  });

  it('holds the rest in an internal card', () => {
    expect(byId.get('internal.c1')!.attrs).toMatchObject({ stereotype: 'internal', operationIds: 'b' });
    expect(byId.get('internal.c2')!.attrs).toMatchObject({ operationIds: 'q' });
    expect(result).toMatchObject({ clusters: 2, exposed: 3, members: 5 });
  });

  it('ends the links between clusters on the APIs, summed', () => {
    expect(result.graph.edges).toContainEqual(expect.objectContaining({ source: 'internal.c2', target: 'api.c1', kind: 'calls', count: 1 }));
    expect(result.graph.edges).toContainEqual(expect.objectContaining({ source: 'api.c2', target: 'api.c1', kind: 'calls', count: 3 }));
  });

  it('can leave the internals out', () => {
    expect(materializeApis(g, { ...options, internals: false }).graph.nodes.map((n) => n.id).sort()).toEqual(['api.c1', 'api.c2', 'lone']);
  });

  it('does nothing without clusters or without links between them', () => {
    const plain = graph([node('a', 'function', null)], []);
    expect(materializeApis(plain, options).graph).toBe(plain);
    const apart = graph([node('a', 'function', 'c1'), node('b', 'function', 'c2')], []);
    expect(materializeApis(apart, options).clusters).toBe(0);
  });
});

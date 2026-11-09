import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode, NodeKind } from '../../graph/code-graph';
import { materializeGateways } from './api-gateway';

const node = (id: string, cluster: string | null, kind: NodeKind = 'function'): CodeNode => ({ id, kind, name: id, parent: null, attrs: cluster === null ? {} : { cluster } });
const call = (source: string, target: string, count = 1): CodeEdge => ({ source, target, kind: 'calls', count });
const graph = (nodes: CodeNode[], edges: CodeEdge[]): CodeGraph =>
  ({ schema: 'code-graph/3', meta: { name: 't', languages: [], root: '.', generator: { name: 't', version: '0' }, generatedAt: '', format: 0 }, nodes, edges }) as CodeGraph;

const options = { memberKinds: new Set(['function']), useKinds: new Set(['calls']), mode: 'cluster' as const, resolution: 1, groups: [], onlyWhenSimpler: true, absorb: false, onlyGatewayLinks: false };

// three users in c2 and c3 each call both entries of c1: six links into one zone
const nodes = [node('a', 'c1'), node('b', 'c1'), node('p', 'c2'), node('q', 'c2'), node('r', 'c3')];
const calls = [call('p', 'a', 2), call('p', 'b'), call('q', 'a'), call('q', 'b'), call('r', 'a'), call('r', 'b', 4), call('a', 'b')];
const g = graph(nodes, calls);

const link = (result: CodeGraph, source: string, target: string) => result.edges.find((edge) => edge.source === source && edge.target === target);

describe('materializeGateways', () => {
  const result = materializeGateways(g, options);

  it('sends what enters a zone through its gateway: one link per user and one per member', () => {
    expect(result).toMatchObject({ gateways: 1, before: 6, after: 5 });
    expect(result.graph.edges.filter((edge) => edge.source === 'gateway.c1' || edge.target === 'gateway.c1')).toHaveLength(5);
    expect(link(result.graph, 'p', 'a')).toBeUndefined();
  });

  it('names the two legs, the use of the API and what implements it, and keeps the counts', () => {
    expect(link(result.graph, 'p', 'gateway.c1')).toMatchObject({ kind: 'uses', count: 3 });
    expect(link(result.graph, 'gateway.c1', 'a')).toMatchObject({ kind: 'backs', count: 4 });
    expect(link(result.graph, 'gateway.c1', 'b')).toMatchObject({ kind: 'backs', count: 6 });
  });

  it('leaves the uses inside a zone as they are, unless only the gateway links are wanted', () => {
    expect(link(result.graph, 'a', 'b')).toMatchObject({ kind: 'calls', count: 1 });
    expect(materializeGateways(g, { ...options, onlyGatewayLinks: true }).graph.edges.some((edge) => edge.kind === 'calls')).toBe(false);
  });

  it('lists the contract on the card, the most used first', () => {
    const card = result.graph.nodes.find((candidate) => candidate.id === 'gateway.c1')!;
    expect(card.attrs).toMatchObject({ stereotype: 'gateway', operationIds: 'b\na', consumers: 3, entries: 2, cluster: 'c1', zone: 1 });
  });

  it('only puts a gateway where it saves links, unless told otherwise', () => {
    const single = graph(nodes, [call('p', 'a')]);
    expect(materializeGateways(single, options).graph).toBe(single);
    expect(materializeGateways(single, { ...options, onlyWhenSimpler: false }).gateways).toBe(1);
  });

  const more = [...nodes, node('s', 'c2'), node('t', 'c1'), node('r2', 'c3')];
  const moreCalls = [...calls, call('p', 's'), call('r', 's'), call('r2', 'a'), call('r2', 'b'), call('r2', 's')];

  it('shares one gateway between the clusters of a listed zone, their own uses staying direct', () => {
    const shared = materializeGateways(graph(more, moreCalls), { ...options, groups: ['c1 c2'] });
    expect(shared.graph.nodes.find((candidate) => candidate.id === 'gateway.g0')?.attrs).toMatchObject({ zone: 2, entries: 3 });
    expect(link(shared.graph, 'p', 'gateway.g0')).toBeUndefined();
    expect(link(shared.graph, 'p', 's')).toBeDefined();
  });

  it('groups the clusters that use each other when asked to', () => {
    const pairs = graph(
      [node('a', 'c1'), node('b', 'c1'), node('s', 'c2'), node('p', 'c3'), node('q', 'c3'), node('u', 'c4')],
      [call('s', 'a', 20), call('s', 'b', 20), call('a', 's', 20), call('u', 'p', 20), call('q', 'u', 20), ...['p', 'q', 'u'].flatMap((user) => [call(user, 'a'), call(user, 'b')])],
    );
    const zoned = materializeGateways(pairs, { ...options, mode: 'coupled' });
    const gateways = zoned.graph.nodes.filter((candidate) => candidate.attrs?.['stereotype'] === 'gateway');
    expect(gateways.map((candidate) => candidate.attrs?.['zone'])).toEqual([2]);
    expect(materializeGateways(pairs, options)).toMatchObject({ gateways: 1, before: 8, after: 6 });
    expect(zoned).toMatchObject({ before: 6, after: 5 });
  });

  it('does nothing without clusters', () => {
    const plain = graph([node('a', null), node('b', null)], [call('a', 'b')]);
    expect(materializeGateways(plain, options).graph).toBe(plain);
  });
});

describe('materializeGateways with the API as rows of the card', () => {
  const result = materializeGateways(g, { ...options, absorb: true });
  const ids = result.graph.nodes.map((candidate) => candidate.id);

  it('turns the members used from outside into the rows of the card', () => {
    expect(ids).not.toContain('a');
    expect(ids).not.toContain('b');
    expect(result.graph.nodes.find((candidate) => candidate.id === 'gateway.c1')?.attrs).toMatchObject({ stereotype: 'gateway', operationIds: 'b\na', entries: 2, consumers: 3 });
  });

  it('ends every use from outside on the card, counts added up, and counts the saving', () => {
    expect(result.graph.edges.find((edge) => edge.source === 'p' && edge.target === 'gateway.c1')).toMatchObject({ kind: 'uses', count: 3 });
    expect(result).toMatchObject({ gateways: 1, before: 6, after: 3 });
  });

  it('shows what the API rests on: its members\' own uses leave the card as implementation, whatever their kind', () => {
    const rests = graph(
      [...nodes, node('x', 'c1', 'field'), node('y', 'c1')],
      [...calls, { source: 'a', target: 'x', kind: 'reads', count: 2 }, call('b', 'x'), call('b', 'y')],
    );
    const { graph: out } = materializeGateways(rests, { ...options, absorb: true, onlyGatewayLinks: true });
    expect(out.edges.filter((edge) => edge.source === 'gateway.c1')).toEqual([
      expect.objectContaining({ target: 'x', kind: 'backs', count: 3 }),
      expect.objectContaining({ target: 'y', kind: 'backs', count: 1 }),
    ]);
  });

  it('calls a use of another gateway a use, even from a gateway', () => {
    const both = graph(
      [...nodes, node('s', 'c2')],
      [...calls, call('p', 's'), call('q', 's'), call('r', 's'), call('a', 's')],
    );
    const { graph: out } = materializeGateways(both, { ...options, absorb: true, onlyWhenSimpler: false });
    expect(out.edges.find((edge) => edge.source === 'gateway.c1' && edge.target === 'gateway.c2')).toMatchObject({ kind: 'uses' });
  });
});

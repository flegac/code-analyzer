// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { GraphNode } from '../../graph/model/graph-node';
import type { GraphLink } from '../../graph/model/graph.model';
import { BatchedLinkService } from './batched-link.service';

const node = (id: string): GraphNode => new GraphNode(id);
const link = (source: string, target: string, kind = 'references', count = 1): GraphLink => ({ source, target, label: 'relation', kind, count });

/** The service without its constructor: only `drawn()` and what it reads are needed here. */
const serviceWith = (
  nodes: readonly GraphNode[],
  endsOf: ((source: GraphNode, target: GraphNode) => { source: GraphNode; target: GraphNode }) | null,
): BatchedLinkService => {
  const stub = Object.create(BatchedLinkService.prototype) as unknown as {
    graphs: { findNode: (id: string) => GraphNode | undefined };
    endsOf: ((source: GraphNode, target: GraphNode) => { source: GraphNode; target: GraphNode }) | null;
  };
  stub.graphs = { findNode: (id) => nodes.find((node) => node.id === id) };
  stub.endsOf = endsOf;
  return stub as unknown as BatchedLinkService;
};
const drawn = (service: BatchedLinkService, links: readonly GraphLink[]): { link: GraphLink; source: GraphNode; target: GraphNode }[] =>
  (service as unknown as { drawn: (links: readonly GraphLink[]) => { link: GraphLink; source: GraphNode; target: GraphNode }[] }).drawn(links);

describe('the links drawn between clusters', () => {
  it('keeps one line for several references of the same relation between the same two clusters', () => {
    const [a, b] = [node('a'), node('b')];
    const [frameA, frameB] = [node('\u0000cluster:A'), node('\u0000cluster:B')];
    const service = serviceWith([a, b], () => ({ source: frameA, target: frameB }));
    expect(drawn(service, [link('a', 'b'), link('b', 'a'), link('a', 'b')])).toHaveLength(1);
  });

  it('keeps the reference with the most occurrences as the one drawn', () => {
    const [a, b] = [node('a'), node('b')];
    const [frameA, frameB] = [node('\u0000cluster:A'), node('\u0000cluster:B')];
    const service = serviceWith([a, b], () => ({ source: frameA, target: frameB }));
    const [kept] = drawn(service, [link('a', 'b', 'references', 1), link('a', 'b', 'references', 5)]);
    expect(kept.link.count).toBe(5);
  });

  it('keeps the links of different relations between the same clusters', () => {
    const [a, b] = [node('a'), node('b')];
    const [frameA, frameB] = [node('\u0000cluster:A'), node('\u0000cluster:B')];
    const service = serviceWith([a, b], () => ({ source: frameA, target: frameB }));
    expect(drawn(service, [link('a', 'b', 'references'), link('a', 'b', 'inferred')])).toHaveLength(2);
  });

  it('keeps several references between the same cards, which are not a cluster multi-edge', () => {
    const [a, b] = [node('a'), node('b')];
    const service = serviceWith([a, b], null);
    expect(drawn(service, [link('a', 'b'), link('a', 'b')])).toHaveLength(2);
  });
});

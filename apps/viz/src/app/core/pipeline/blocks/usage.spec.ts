import { describe, expect, it } from 'vitest';

import { type CodeEdge, type CodeGraph, type CodeNode, type EdgeKind, type NodeKind, SCHEMA } from '../../graph/code-graph';
import { createBlock } from '../registry';
import { runPipeline } from '../pipeline';
import { annotateUsage } from './usage';

const node = (id: string, kind: NodeKind, parent: string | null = null): CodeNode => ({ id, kind, name: id, parent });
const edge = (source: string, target: string, kind: EdgeKind = 'calls', count = 1): CodeEdge => ({ source, target, kind, count });
const graphOf = (nodes: CodeNode[], edges: CodeEdge[]): CodeGraph => ({ schema: SCHEMA, meta: { name: 't' }, nodes, edges });

const OPTIONS = { hubFanIn: 3, godMembers: 4, unused: true };
const attr = (graph: CodeGraph, id: string, key: string) => graph.nodes.find((n) => n.id === id)?.attrs?.[key];

describe('annotateUsage', () => {
  const graph = graphOf(
    [node('m', 'module'), ...['a', 'b', 'c', 'd', 'util', 'orphan'].map((id) => node(id, 'function', 'm'))],
    [edge('a', 'util', 'calls', 5), edge('b', 'util'), edge('c', 'util'), edge('d', 'a'), edge('a', 'd')],
  );
  const { graph: annotated, summary } = annotateUsage(graph, OPTIONS);

  it('counts users, used nodes and occurrences', () => {
    expect(attr(annotated, 'util', 'fanIn')).toBe(3);
    expect(attr(annotated, 'util', 'uses')).toBe(7);
    expect(attr(annotated, 'a', 'fanOut')).toBe(2);
  });

  it('marks the hubs', () => {
    expect(attr(annotated, 'util', 'hub')).toBe('hub');
    expect(attr(annotated, 'a', 'hub')).toBeUndefined();
    expect(summary.hubs).toBe(1);
  });

  it('marks the nodes of a loop of uses', () => {
    expect(attr(annotated, 'a', 'problem')).toBe('cycle');
    expect(attr(annotated, 'd', 'problem')).toBe('cycle');
    expect(summary.cycles).toBe(2);
  });

  it('marks what nothing uses, but not the entry points', () => {
    expect(attr(annotated, 'orphan', 'problem')).toBe('unused');
    expect(attr(annotated, 'b', 'problem')).toBe('unused');
    const withMain = annotateUsage(graphOf([node('main', 'function')], []), OPTIONS).graph;
    expect(attr(withMain, 'main', 'problem')).toBeUndefined();
  });

  it('marks a container with too many members', () => {
    expect(attr(annotated, 'm', 'problem')).toBe('too-big');
    expect(summary.tooBig).toBe(1);
  });

  it('does not flag the code outside the project', () => {
    const external = { ...node('lib', 'module'), origin: 'external' as const };
    expect(attr(annotateUsage(graphOf([external], []), OPTIONS).graph, 'lib', 'problem')).toBeUndefined();
  });

  it('survives long chains of uses', () => {
    const ids = Array.from({ length: 20000 }, (_, i) => `n${i}`);
    const chain = graphOf(ids.map((id) => node(id, 'function')), ids.slice(1).map((id, i) => edge(ids[i], id)));
    expect(() => annotateUsage(chain, OPTIONS)).not.toThrow();
  });
});

describe('with-attribute', () => {
  it('keeps the nodes having the attribute, or a given value', () => {
    const base = graphOf([node('x', 'function'), node('y', 'function')], []);
    const run = (params: Record<string, string>) =>
      runPipeline(base, [createBlock('usage-metrics', { unused: true }), createBlock('with-attribute', params)]).graph.nodes.map((n) => n.id);
    expect(run({ attribute: 'problem', value: '' })).toEqual(['x', 'y']);
    expect(run({ attribute: 'problem', value: 'cycle' })).toEqual([]);
    expect(run({ attribute: 'hub', value: '' })).toEqual([]);
  });
});

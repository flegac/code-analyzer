import { describe, expect, it } from 'vitest';

import { type CodeEdge, type CodeGraph, type CodeNode, type EdgeKind, type NodeKind, SCHEMA } from '../../../graph/model/code-graph';
import { annotateFlow } from './dataflow';

const node = (id: string, kind: NodeKind, extra: Partial<CodeNode> = {}): CodeNode => ({ id, kind, name: id, parent: null, ...extra });
const edge = (source: string, target: string, kind: EdgeKind): CodeEdge => ({ source, target, kind });

/** read(raw) -> parse -> writes parsed -> render reads parsed -> out (written). */
const pipeline = (): CodeGraph => ({
  schema: SCHEMA,
  meta: { name: 'flow' },
  nodes: [node('raw', 'field'), node('parse', 'function'), node('parsed', 'field'), node('render', 'function'), node('out', 'field'), node('lib', 'function', { origin: 'external' })],
  edges: [edge('parse', 'raw', 'reads'), edge('parse', 'parsed', 'writes'), edge('render', 'parsed', 'reads'), edge('render', 'out', 'writes'), edge('render', 'lib', 'calls')],
});

const attr = (graph: CodeGraph, id: string, key: string) => graph.nodes.find((candidate) => candidate.id === id)?.attrs?.[key];

describe('annotateFlow', () => {
  const { graph, summary } = annotateFlow(pipeline(), true);

  it('puts the stages in the order the data goes through', () => {
    const stages = ['raw', 'parse', 'parsed', 'render', 'out'].map((id) => attr(graph, id, 'stage') as number);
    expect(stages).toEqual([...stages].sort((a, b) => a - b));
    expect(stages[0]).toBe(0);
    expect(stages[4]).toBe(1);
    expect(new Set(stages).size).toBe(5);
  });

  it('names the sources and the sinks', () => {
    expect(attr(graph, 'raw', 'flowRole')).toBe('source');
    expect(attr(graph, 'out', 'flowRole')).toBe('sink');
    expect(attr(graph, 'parse', 'flowRole')).toBe('step');
    expect(summary).toMatchObject({ nodes: 5, stages: 5, sources: 1, sinks: 1 });
  });

  it('turns the reads round, so that every link goes the way the data does', () => {
    expect(graph.edges).toContainEqual(edge('raw', 'parse', 'read_by'));
    expect(graph.edges).toContainEqual(edge('parse', 'parsed', 'writes'));
    expect(graph.edges).toContainEqual(edge('render', 'lib', 'calls'));
  });

  it('leaves the links as they are when asked to', () => {
    expect(annotateFlow(pipeline(), false).graph.edges).toContainEqual(edge('parse', 'raw', 'reads'));
  });

  it('leaves the nodes of libraries and those that no data goes through without a stage', () => {
    expect(attr(graph, 'lib', 'stage')).toBeUndefined();
    const alone = annotateFlow({ ...pipeline(), nodes: [...pipeline().nodes, node('alone', 'function')] }, true);
    expect(attr(alone.graph, 'alone', 'stage')).toBeUndefined();
  });

  it('gives a loop of calls one stage and calls it a loop', () => {
    const loop: CodeGraph = {
      schema: SCHEMA,
      meta: { name: 'loop' },
      nodes: [node('a', 'function'), node('b', 'function'), node('c', 'function')],
      edges: [edge('a', 'b', 'calls'), edge('b', 'a', 'calls'), edge('b', 'c', 'calls')],
    };
    const result = annotateFlow(loop, true).graph;
    expect(attr(result, 'a', 'stage')).toBe(attr(result, 'b', 'stage'));
    expect(attr(result, 'a', 'flowRole')).toBe('loop');
    expect(attr(result, 'c', 'stage')).toBe(1);
  });

  it('copes with a long chain without recursion', () => {
    const ids = Array.from({ length: 5000 }, (_, index) => `n${index}`);
    const chain: CodeGraph = { schema: SCHEMA, meta: { name: 'chain' }, nodes: ids.map((id) => node(id, 'function')), edges: ids.slice(1).map((id, index) => edge(ids[index], id, 'calls')) };
    expect(attr(annotateFlow(chain, true).graph, 'n4999', 'stage')).toBe(1);
  });
});

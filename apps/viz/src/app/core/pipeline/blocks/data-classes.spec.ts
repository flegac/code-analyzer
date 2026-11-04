import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode, NodeKind } from '../../graph/code-graph';
import { gatherDataClasses } from './data-classes';

const node = (id: string, kind: NodeKind, cluster: string, extra: Record<string, string | number> = {}): CodeNode => ({ id, kind, name: id, parent: null, attrs: { cluster, ...extra } });
const edge = (source: string, target: string, kind: CodeEdge['kind'], count = 1): CodeEdge => ({ source, target, kind, count });
const graph = (nodes: CodeNode[], edges: CodeEdge[]): CodeGraph => ({ schema: 'code-graph/3', meta: { name: 't', languages: [], root: '.', generator: { name: 't', version: '0' }, generatedAt: '', format: 0 }, nodes, edges }) as CodeGraph;
const data = new Set(['field', 'variable', 'constant']);

describe('gatherDataClasses', () => {
  const g = graph(
    [
      node('a::Mesh/vertices', 'field', '1', { uses: 5 }),
      node('a::Mesh/faces', 'field', '1', { uses: 9 }),
      node('a::build', 'function', '1'),
      node('b::Cache/items', 'variable', '2'),
      node('b::fill', 'function', '2'),
      node('a::lonely', 'field', 'isolated'),
    ],
    [edge('a::build', 'a::Mesh/vertices', 'writes', 2), edge('a::build', 'a::Mesh/faces', 'writes', 3), edge('b::fill', 'b::Cache/items', 'writes'), edge('b::fill', 'a::Mesh/faces', 'reads')],
  );

  it('gathers the data of each cluster into one class, the others stay as they are', () => {
    const { graph: result, classes, gathered } = gatherDataClasses(g, data);
    expect(classes).toBe(2);
    expect(gathered).toBe(3);
    expect(result.nodes.map((n) => n.id).sort()).toEqual(['a::build', 'a::lonely', 'b::fill', 'model.1', 'model.2']);
  });

  it('lists the data of the class, the most used first', () => {
    const model = gatherDataClasses(g, data).graph.nodes.find((n) => n.id === 'model.1')!;
    expect(model.kind).toBe('model');
    expect(model.attrs?.['dataNames']).toBe('faces\nvertices');
    expect(model.attrs?.['members']).toBe(2);
    expect(model.attrs?.['occupies']).toBe(3);
  });

  it('turns the uses of the data into uses of the class, summed', () => {
    const { graph: result } = gatherDataClasses(g, data);
    expect(result.edges.find((e) => e.source === 'a::build' && e.target === 'model.1')?.count).toBe(5);
    expect(result.edges.find((e) => e.source === 'b::fill' && e.target === 'model.1')?.kind).toBe('reads');
  });

  it('numbers the classes of a cluster that has several groups of data, the biggest first', () => {
    const many = graph(
      [node('x::f1', 'field', '3', { subcluster: 'a' }), node('x::f2', 'field', '3', { subcluster: 'a' }), node('x::g1', 'field', '3', { subcluster: 'b' }), node('x::op', 'function', '3')],
      [],
    );
    const titles = gatherDataClasses(many, data).graph.nodes.filter((n) => n.kind === 'model').map((n) => [n.id, n.name]);
    expect(titles).toEqual([
      ['model.3.a', expect.stringMatching(/ 1$/)],
      ['model.3.b', expect.stringMatching(/ 2$/)],
    ]);
  });

  it('does nothing without clusters', () => {
    const plain = graph([{ id: 'a', kind: 'field', name: 'a', parent: null }], []);
    expect(gatherDataClasses(plain, data).graph).toBe(plain);
  });
});

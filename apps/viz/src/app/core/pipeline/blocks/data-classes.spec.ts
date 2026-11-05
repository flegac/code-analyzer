import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode, NodeKind } from '../../graph/code-graph';
import { gatherDataClasses } from './data-classes';

const node = (id: string, kind: NodeKind, cluster: string, extra: Record<string, string | number> = {}): CodeNode => ({ id, kind, name: id, parent: null, attrs: { cluster, ...extra } });
const edge = (source: string, target: string, kind: CodeEdge['kind'], count = 1): CodeEdge => ({ source, target, kind, count });
const graph = (nodes: CodeNode[], edges: CodeEdge[]): CodeGraph => ({ schema: 'code-graph/3', meta: { name: 't', languages: [], root: '.', generator: { name: 't', version: '0' }, generatedAt: '', format: 0 }, nodes, edges }) as CodeGraph;
const data = new Set(['field', 'variable', 'constant']);
const operations = new Set(['function', 'method']);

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

  it('gathers the operations of each cluster into a service class beside its data class', () => {
    const { graph: result, classes, gathered } = gatherDataClasses(g, data, operations);
    expect(classes).toBe(4);
    expect(gathered).toBe(5);
    expect(result.nodes.map((n) => n.id).sort()).toEqual(['a::lonely', 'model.1', 'model.2', 'service.1', 'service.2']);
    const service = result.nodes.find((n) => n.id === 'service.1')!;
    expect(service.kind).toBe('service');
    expect(service.attrs).toMatchObject({ stereotype: 'service', operationNames: 'build()', operations: 1, title: result.nodes.find((n) => n.id === 'model.1')!.attrs?.['title'] });
  });

  it('links the service classes to the data classes they use and to one another', () => {
    const { graph: result } = gatherDataClasses(g, data, operations);
    expect(result.edges.find((e) => e.source === 'service.1' && e.target === 'model.1')?.count).toBe(5);
    expect(result.edges.find((e) => e.source === 'service.2' && e.target === 'model.1')?.kind).toBe('reads');
    expect(result.edges.some((e) => e.source === 'service.1' && e.target === 'service.1')).toBe(false);
  });

  it('numbers the data class and the service class of a group alike', () => {
    const many = graph(
      [node('x::f1', 'field', '3', { subcluster: 'a' }), node('x::f2', 'field', '3', { subcluster: 'a' }), node('x::op1', 'function', '3', { subcluster: 'a' }), node('x::g1', 'field', '3', { subcluster: 'b' }), node('x::op2', 'function', '3', { subcluster: 'b' })],
      [],
    );
    const titles = gatherDataClasses(many, data, operations).graph.nodes.map((n) => [n.id, n.name]);
    expect(titles).toEqual(expect.arrayContaining([['model.3.a', expect.stringMatching(/ 1$/)], ['service.3.a', expect.stringMatching(/ 1$/)], ['model.3.b', expect.stringMatching(/ 2$/)], ['service.3.b', expect.stringMatching(/ 2$/)]]));
  });

  it('tells the layout how big a card is', () => {
    const model = gatherDataClasses(g, data, operations).graph.nodes.find((n) => n.id === 'model.1')!;
    expect(model.attrs?.['cardWidth']).toBeGreaterThan(0);
    expect(model.attrs?.['cardHeight']).toBeGreaterThan(0);
  });

  it('keeps the place of its members in the flow of data', () => {
    const staged = graph([node('a::x', 'field', '1', { stage: 0.2 }), node('a::y', 'field', '1', { stage: 0.6 }), node('a::z', 'field', '1')], []);
    const model = gatherDataClasses(staged, data).graph.nodes.find((n) => n.id === 'model.1')!;
    expect(model.attrs?.['stage']).toBeCloseTo(0.4);
  });

  it('tells how far a card is from the classes its members come from', () => {
    const mixed = graph([node('a::Mesh/x', 'field', '1'), node('a::Mesh/y', 'field', '1'), node('b::Cache/z', 'field', '1'), node('c::Pool/w', 'field', '1')], []);
    const model = gatherDataClasses(mixed, data).graph.nodes.find((n) => n.id === 'model.1')!;
    expect(model.attrs?.['displacement']).toBe(0.5);
    expect(String(model.attrs?.['dataAway']).split('\n').sort()).toEqual(['b::Cache/z', 'c::Pool/w']);
    const real = gatherDataClasses(g, data).graph.nodes.find((n) => n.id === 'model.2')!;
    expect(real.attrs?.['displacement']).toBe(0);
  });

  it('does nothing without clusters', () => {
    const plain = graph([{ id: 'a', kind: 'field', name: 'a', parent: null }], []);
    expect(gatherDataClasses(plain, data).graph).toBe(plain);
  });
});

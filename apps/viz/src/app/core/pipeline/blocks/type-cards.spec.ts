import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode, NodeKind } from '../../graph/code-graph';
import { cardTypes, occupiedBy } from './type-cards';

const node = (id: string, kind: NodeKind, parent: string | null, extra: Partial<CodeNode> = {}): CodeNode => ({ id, kind, name: id.split(/::|\//).pop(), parent, ...extra });
const edge = (source: string, target: string, kind: CodeEdge['kind'], count = 1): CodeEdge => ({ source, target, kind, count });
const graph = (nodes: CodeNode[], edges: CodeEdge[]): CodeGraph => ({ schema: 'code-graph/3', meta: { name: 't', languages: [], root: '.', generator: { name: 't', version: '0' }, generatedAt: '', format: 0 }, nodes, edges }) as CodeGraph;
const types = new Set(['class', 'interface', 'enum']);
const data = new Set(['field', 'variable', 'constant']);
const operations = new Set(['function', 'method']);

describe('cardTypes', () => {
  const g = graph(
    [
      node('m.rs', 'module', null),
      node('m.rs::Mesh', 'class', 'm.rs', { attrs: { declared: 'struct' } }),
      node('m.rs::Mesh/vertices', 'field', 'm.rs::Mesh', { loc: { file: 'm.rs', line: 3 } }),
      node('m.rs::Mesh/faces', 'field', 'm.rs::Mesh', { loc: { file: 'm.rs', line: 2 } }),
      node('m.rs::Mesh/area', 'method', 'm.rs::Mesh'),
      node('m.rs::Shape', 'interface', 'm.rs', { attrs: { declared: 'trait' } }),
      node('m.rs::Shape/area', 'method', 'm.rs::Shape'),
      node('m.rs::draw', 'function', 'm.rs'),
    ],
    [
      edge('m.rs', 'm.rs::Mesh', 'contains'),
      edge('m.rs::Mesh', 'm.rs::Mesh/area', 'contains'),
      edge('m.rs::Mesh/area', 'm.rs::Mesh/faces', 'reads'),
      edge('m.rs::Mesh/vertices', 'm.rs::Shape', 'type_of'),
      edge('m.rs::draw', 'm.rs::Mesh/area', 'calls', 2),
      edge('m.rs::Mesh', 'm.rs::Shape', 'implements'),
    ],
  );

  it('gathers the members of each type into it, what is not a member stays', () => {
    const { graph: result, cards, gathered } = cardTypes(g, types, data, operations);
    expect(cards).toBe(2);
    expect(gathered).toBe(4);
    expect(result.nodes.map((n) => n.id).sort()).toEqual(['m.rs', 'm.rs::Mesh', 'm.rs::Shape', 'm.rs::draw']);
  });

  it('lists the fields then the methods, in the order of the source, under the name and the kind the language gives', () => {
    const mesh = cardTypes(g, types, data, operations).graph.nodes.find((n) => n.id === 'm.rs::Mesh')!;
    expect(mesh.kind).toBe('class');
    expect(mesh.attrs).toMatchObject({ title: 'Mesh', stereotype: 'struct', dataNames: 'faces\nvertices', members: 2, operationNames: 'area()', operations: 1 });
    expect(cardTypes(g, types, data, operations).graph.nodes.find((n) => n.id === 'm.rs::Shape')?.attrs?.['stereotype']).toBe('trait');
  });

  it('turns what happens between members into links between the types', () => {
    const { graph: result } = cardTypes(g, types, data, operations);
    expect(result.edges.find((e) => e.source === 'm.rs::draw' && e.target === 'm.rs::Mesh')?.count).toBe(2);
    expect(result.edges.find((e) => e.source === 'm.rs::Mesh' && e.target === 'm.rs::Shape' && e.kind === 'type_of')).toBeDefined();
    expect(result.edges.some((e) => e.source === e.target)).toBe(false);
  });

  it('falls back on the kind of the node when the parser gave no keyword', () => {
    const plain = graph([node('a', 'enum', null), node('a/x', 'constant', 'a')], []);
    expect(cardTypes(plain, types, data, operations).graph.nodes[0].attrs?.['stereotype']).toBe('enum');
  });

  it('does nothing without types', () => {
    const none = graph([node('f', 'function', null)], []);
    expect(cardTypes(none, types, data, operations).graph).toBe(none);
  });

  it('draws a file as a card when it holds data or operations of its own, and leaves the others plain', () => {
    const files = graph(
      [
        node('a.ts', 'module', null),
        node('a.ts::load', 'function', 'a.ts'),
        node('a.ts::LIMIT', 'constant', 'a.ts'),
        node('b.ts', 'module', null),
        node('b.ts::Box', 'class', 'b.ts'),
        node('b.ts::Box/open', 'method', 'b.ts::Box'),
      ],
      [edge('a.ts::load', 'b.ts::Box/open', 'calls')],
    );
    const { graph: result, cards } = cardTypes(files, new Set([...types, 'module']), data, operations);
    expect(cards).toBe(2);
    expect(result.nodes.map((n) => n.id).sort()).toEqual(['a.ts', 'b.ts', 'b.ts::Box']);
    expect(result.nodes.find((n) => n.id === 'a.ts')?.attrs?.['stereotype']).toBe('module');
    expect(result.nodes.find((n) => n.id === 'b.ts')?.attrs?.['stereotype']).toBeUndefined();
    expect(result.edges.map((e) => `${e.source}>${e.target}`)).toEqual(['a.ts>b.ts::Box']);
  });
});

describe('occupiedBy', () => {
  it('reserves the disc round a card, which is more than its area for a long thin one', () => {
    expect(occupiedBy(12, 3)).toBeGreaterThan(Math.ceil(0.5 * 12 * 3));
    expect(occupiedBy(8, 8)).toBeGreaterThanOrEqual(32);
    expect(occupiedBy(0, 0)).toBe(1);
  });
});

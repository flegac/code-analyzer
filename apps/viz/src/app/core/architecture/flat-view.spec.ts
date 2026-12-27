import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode } from '../../graph/model/code-graph';
import { flatViewOf, type FlatStep, type Relation } from './flat-view';
import { sourceFilesOf } from './sources';

const module = (file: string): CodeNode => ({ id: file, kind: 'module', name: file, loc: { file, line: 1 } });
const member = (id: string, kind: CodeNode['kind'], parent: string): CodeNode => ({ id, kind, name: id, parent });
const edge = (source: string, target: string, kind: CodeEdge['kind']): CodeEdge => ({ source, target, kind });

const graph = {
  nodes: [module('a.ts'), module('b.ts'), member('Store', 'class', 'a.ts'), member('save', 'method', 'Store'), member('load', 'function', 'b.ts'), member('parse', 'function', 'b.ts')],
  edges: [edge('save', 'load', 'calls'), edge('load', 'parse', 'calls'), edge('a.ts', 'load', 'imports')],
} as unknown as CodeGraph;

// `c` holds the class and, in a cluster of its own, the two functions
const way = (...ids: string[]): FlatStep[] => ids.map((id, index) => ({ id, kind: index === ids.length - 1 ? 'node' : 'cluster' }));
const paths = [way('c', 'Store'), way('c', 'io', 'load'), way('c', 'io', 'parse')];
const view = (relation: Relation) => flatViewOf(graph, sourceFilesOf(graph), paths, 'c', relation, (id) => `the ${id}`);

describe('flatViewOf', () => {
  it('shows a card per thing directly inside, a use of a member going to the card holding it', () => {
    const calls = view('calls');

    expect(calls.cards.map((card) => [card.name, card.lines])).toEqual([['Store', ['save']], ['the io', ['load', 'parse']]]);
    // the call between the two functions is inside one card
    expect(calls.links).toEqual([{ from: 'Store', to: 'io', count: 1 }]);
    expect(calls.counts.get('writes')).toBe(0);
  });

  it('shows the files for the imports, the only things that import', () => {
    const imports = view('imports');

    expect(imports.cards.map((card) => card.name)).toEqual(['a.ts', 'b.ts']);
    expect(imports.links).toEqual([{ from: 'a.ts', to: 'b.ts', count: 1 }]);
  });
});

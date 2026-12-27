import { describe, expect, it } from 'vitest';

import type { CodeGraph, CodeNode, EdgeKind } from '../../graph/model/code-graph';
import { architectureOf } from './architecture';
import { markedInterface, markedUsages, marksOf, rowsOf } from './explorer';
import { follow, mostUsed, elementsOf } from './follow';
import { interfaceOf } from './module-interface';
import { sourceFilesOf } from './sources';

const file = (path: string): CodeNode => ({ id: path, kind: 'module', loc: { file: path, line: 1 } });
const inFile = (id: string, kind: CodeNode['kind'], path: string, parent = path): CodeNode => ({ id, kind, name: id, parent, loc: { file: path, line: 2 } });
const edge = (source: string, target: string, kind: EdgeKind) => ({ source, target, kind });

const graph: CodeGraph = {
  schema: 'code-graph/3',
  meta: { name: 'p' },
  nodes: [
    file('app/ui/view.ts'), file('app/core/store.ts'), file('app/util/log.ts'),
    inFile('Store', 'class', 'app/core/store.ts'), inFile('items', 'field', 'app/core/store.ts', 'Store'), inFile('add', 'method', 'app/core/store.ts', 'Store'),
    inFile('render', 'function', 'app/ui/view.ts'), inFile('click', 'function', 'app/ui/view.ts'), inFile('log', 'function', 'app/util/log.ts'),
  ],
  edges: [
    edge('app/ui/view.ts', 'Store', 'imports'), edge('render', 'items', 'reads'), edge('click', 'add', 'calls'), edge('add', 'items', 'writes'), edge('add', 'log', 'calls'),
  ],
};
const sources = sourceFilesOf(graph);

describe('the interface of a module', () => {
  it('lists what the outside uses of it, by whom, and what it needs', () => {
    const result = interfaceOf(graph, sources, 'app/core');

    expect(result.offered.map((symbol) => symbol.name).sort()).toEqual(['Store', 'Store.add', 'Store.items']);
    expect(result.usedBy.map((side) => side.id)).toEqual(['app/ui']);
    expect(result.dependsOn).toMatchObject([{ id: 'app/util', symbols: [{ name: 'log', users: ['app/core/store.ts'] }] }]);
  });

});

describe('the file of a node', () => {
  it('keeps its path on disk when a Rust module is drawn inside its folder', () => {
    const rust = sourceFilesOf({ ...graph, nodes: [file('src/a.rs'), file('src/a/b.rs')], edges: [] });

    expect(rust.files).toEqual(['src/a/a.rs', 'src/a/b.rs']);
    expect(rust.stored('src/a/a.rs')).toBe('src/a.rs');
  });
});

describe('a use matched by name alone', () => {
  it('counts between two files only when one imports the other', () => {
    const guessed = { ...graph, edges: [...graph.edges, { ...edge('log', 'items', 'reads'), confidence: 'heuristic' as const }] };

    expect(follow(guessed, sources, 'items', 1)!.after[0].map((one) => one.id)).toEqual(['render']);
  });
});

describe('an element followed', () => {
  it('has what writes a field before it and what reads it after, with their callers further out', () => {
    const result = follow(graph, sources, 'items', 2)!;

    expect(result.before.map((level) => level.map((one) => one.id))).toEqual([['add'], ['click']]);
    expect(result.after.map((level) => level.map((one) => one.id))).toEqual([['render']]);
  });

  it('has the callers of a function before it and what it calls after', () => {
    const result = follow(graph, sources, 'add', 1)!;

    expect(result.before[0].map((one) => one.id)).toEqual(['click']);
    expect(result.after[0].map((one) => one.id)).toEqual(['log']);
  });

  it('follows a type with its members', () => {
    const result = follow(graph, sources, 'Store', 1)!;

    expect(result.before[0].map((one) => one.id)).toEqual(['click']);
    expect(result.after[0].map((one) => one.id)).toEqual(['render']);
  });

  it('suggests the most used elements', () => {
    expect(mostUsed(graph, sources, elementsOf(graph, sources), 1)[0].id).toBe('items');
  });
});

describe('the tree beside the drawing', () => {
  const elements = elementsOf(graph, sources);

  it('shows the members of a type once the folders, the file and the type are expanded', () => {
    expect(rowsOf(sources, elements, new Set()).map((row) => row.name)).toEqual(['core', 'ui', 'util']);

    const rows = rowsOf(sources, elements, new Set(['app/core', 'app/core/store.ts', 'Store']));

    expect(rows.map((row) => [row.name, row.depth])).toEqual([['core', 0], ['store.ts', 1], ['Store', 2], ['items', 3], ['add', 3], ['ui', 0], ['util', 0]]);
  });

  it('places the usages of an element on the closed boxes that hold them', () => {
    const boxes = architectureOf({ files: sources.files, imports: [] }, new Set()).boxes;

    const marks = marksOf(boxes, markedUsages(follow(graph, sources, 'items', 1)!));

    expect(marks.get('app/core')).toMatchObject({ center: true, before: 1 });
    expect(marks.get('app/ui')).toMatchObject({ center: false, after: 1 });
  });

  it('places the neighbours of a folder round it', () => {
    const boxes = architectureOf({ files: sources.files, imports: [] }, new Set(['app'])).boxes;

    const marks = marksOf(boxes, markedInterface(sources.files, 'app/core', interfaceOf(graph, sources, 'app/core'), null));

    expect(marks.get('app/core')).toMatchObject({ center: true });
    expect(marks.get('app/ui')).toMatchObject({ before: 1, after: 0 });
    expect(marks.get('app/util')).toMatchObject({ before: 0, after: 1 });
  });
});

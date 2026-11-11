import { describe, expect, it } from 'vitest';

import type { CodeGraph, CodeNode } from '../graph/code-graph';
import { splitLanguages } from './language-split';

const node = (id: string, file: string | undefined, project = 'server', parent: string | null = null): CodeNode => ({
  id,
  kind: file ? 'function' : 'package',
  parent,
  ...(file ? { loc: { file, line: 1 } } : {}),
  attrs: { project },
});
const many = (prefix: string, file: string, count: number): CodeNode[] => Array.from({ length: count }, (_, index) => node(`${prefix}${index}`, file));
const graphOf = (nodes: CodeNode[]): CodeGraph => ({ schema: 'code-graph/3', meta: { name: 't' }, nodes, edges: [] }) as unknown as CodeGraph;
const projectOf = (graph: CodeGraph, id: string): unknown => graph.nodes.find((candidate) => candidate.id === id)?.attrs?.['project'];

describe('splitLanguages', () => {
  it('gives each language of a project its own project', () => {
    const graph = splitLanguages(graphOf([...many('p', 'app/a.py', 6), ...many('s', 'db/q.sql', 5)]));
    expect(projectOf(graph, 'p0')).toBe('server · Python');
    expect(projectOf(graph, 's0')).toBe('server · SQL');
  });

  it('keeps a language with a few nodes in the main one', () => {
    const graph = splitLanguages(graphOf([...many('p', 'a.py', 6), ...many('s', 'q.sql', 5), ...many('r', 'x.rs', 2)]));
    expect(projectOf(graph, 'r0')).toBe('server · Python');
  });

  it('leaves a project of a single language, and the nodes with no file, alone', () => {
    const single = graphOf([...many('p', 'a.py', 9), ...many('s', 'q.sql', 2)]);
    expect(splitLanguages(single)).toBe(single);
    const mixed = splitLanguages(graphOf([...many('p', 'a.py', 6), ...many('s', 'q.sql', 5), node('dir', undefined)]));
    expect(projectOf(mixed, 'dir')).toBe('server');
  });

  it('takes the language of a node from its parent when it has no file', () => {
    const child: CodeNode = { id: 'c', kind: 'field', parent: 'p0', attrs: { project: 'server' } };
    const graph = splitLanguages(graphOf([...many('p', 'a.py', 6), ...many('s', 'q.sql', 5), child]));
    expect(projectOf(graph, 'c')).toBe('server · Python');
  });

  it('gives a folder the language of most of the files below it', () => {
    const folder = node('dir', undefined, 'server');
    const inside = [...many('p', 'a.py', 6), ...many('s', 'q.sql', 5)].map((candidate) => (candidate.id.startsWith('s') ? { ...candidate, parent: 'dir' } : candidate));
    const graph = splitLanguages(graphOf([...inside, folder]));
    expect(projectOf(graph, 'dir')).toBe('server · SQL');
  });
});

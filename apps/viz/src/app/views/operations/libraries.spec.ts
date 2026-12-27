import { describe, expect, it } from 'vitest';

import { type CodeGraph, SCHEMA } from '../../graph/model/code-graph';
import { DEFAULT_LIBRARIES, summarizeLibraries, withLibraries } from './libraries';

const graph: CodeGraph = {
  schema: SCHEMA,
  meta: { name: 'demo' },
  nodes: [
    { id: 'app', kind: 'module' },
    { id: 'numpy', kind: 'module', origin: 'external', attrs: { library: 'numpy', libraryKind: 'third-party' } },
    { id: 'numpy::array', kind: 'symbol', parent: 'numpy', origin: 'external', attrs: { library: 'numpy', libraryKind: 'third-party' } },
    { id: 'os', kind: 'module', origin: 'external', attrs: { library: 'os', libraryKind: 'standard' } },
  ],
  edges: [
    { source: 'app', target: 'numpy', kind: 'imports' },
    { source: 'app', target: 'os', kind: 'imports' },
    { source: 'app', target: 'numpy::array', kind: 'imports' },
  ],
};

const ids = (value: CodeGraph) => value.nodes.map((node) => node.id).sort();

describe('withLibraries', () => {
  it('ignores every library by default', () => {
    const shown = withLibraries(graph, DEFAULT_LIBRARIES);

    expect(ids(shown)).toEqual(['app']);
    expect(shown.edges).toEqual([]);
  });

  it('can include the libraries but not the standard library', () => {
    const shown = withLibraries(graph, { include: true, standard: false });

    expect(ids(shown)).toEqual(['app', 'numpy', 'numpy::array']);
    expect(shown.edges.map((edge) => edge.target).sort()).toEqual(['numpy', 'numpy::array']);
  });

  it('can include everything', () => {
    expect(withLibraries(graph, { include: true, standard: true })).toBe(graph);
  });

  it('keeps the standard library out when libraries are ignored altogether', () => {
    expect(ids(withLibraries(graph, { include: false, standard: true }))).toEqual(['app']);
  });
});

describe('summarizeLibraries', () => {
  it('counts distinct libraries, not their nodes', () => {
    expect(summarizeLibraries(graph)).toEqual({ thirdParty: 1, standard: 1 });
  });
});

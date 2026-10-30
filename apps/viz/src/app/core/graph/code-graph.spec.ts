import { describe, expect, it } from 'vitest';

import {
  type CodeGraph,
  type Selection,
  SCHEMA,
  defaultSelection,
  featuresOf,
  fromLegacy,
  parseCodeGraph,
  remapKinds,
  selectEdges,
} from './code-graph';
import { linkKey } from './graph.model';

const graph: CodeGraph = {
  schema: SCHEMA,
  meta: { name: 'sample' },
  views: [{ name: 'data-flow', nodeKinds: ['field', 'method'], edgeKinds: ['reads', 'writes'] }],
  nodes: [
    { id: 'm', kind: 'module', loc: { file: 'm.py', line: 1 }, attrs: { lines: 40 } },
    { id: 'm::C', kind: 'type', parent: 'm' },
    { id: 'm::C/x', kind: 'field', parent: 'm::C' },
    { id: 'm::C/run', kind: 'method', parent: 'm::C' },
    { id: 'm::C/stop', kind: 'method', parent: 'm::C' },
  ],
  edges: [
    { source: 'm', target: 'm::C', kind: 'contains' },
    { source: 'm::C/run', target: 'm::C/x', kind: 'reads' },
    { source: 'm::C/run', target: 'm::C/x', kind: 'writes' },
    { source: 'm::C/stop', target: 'm::C/x', kind: 'writes', confidence: 'heuristic' },
    { source: 'm::C/run', target: 'm::C/stop', kind: 'calls' },
  ],
};

const everything: Selection = {
  nodeKinds: new Set(['module', 'type', 'field', 'method']),
  edgeKinds: new Set(['contains', 'calls', 'reads', 'writes']),
  heuristic: true,
};

describe('parseCodeGraph', () => {
  it('accepts a valid document', () => {
    expect(parseCodeGraph(graph).nodes).toHaveLength(5);
  });

  it('rejects other schemas, unknown kinds and dangling edges', () => {
    expect(() => parseCodeGraph({ ...graph, schema: 'x' })).toThrow('code-graph/2');
    expect(() => parseCodeGraph({ ...graph, nodes: [{ id: 'a', kind: 'blob' }] })).toThrow('unknown kind');
    expect(() => parseCodeGraph({ ...graph, edges: [{ source: 'm', target: 'zzz', kind: 'calls' }] })).toThrow('unknown node');
  });
});

describe('selectEdges', () => {
  it('never returns containment and keeps the strongest kind of a pair', () => {
    const { adjacency, kinds } = selectEdges(graph, everything);

    expect(adjacency['m']).toBeUndefined();
    expect(adjacency['m::C/run']).toEqual(['m::C/x', 'm::C/stop']);
    expect(kinds.get(linkKey('m::C/run', 'm::C/x'))).toBe('writes');
  });

  it('drops heuristic edges on demand', () => {
    const { adjacency } = selectEdges(graph, { ...everything, heuristic: false });

    expect(adjacency['m::C/stop']).toEqual([]);
  });

  it('keeps only enabled edge and node kinds', () => {
    const { adjacency } = selectEdges(graph, {
      nodeKinds: new Set(['field', 'method']),
      edgeKinds: new Set(['reads']),
      heuristic: true,
    });

    expect(adjacency).toEqual({ 'm::C/run': ['m::C/x'], 'm::C/x': [] });
  });
});

describe('defaultSelection', () => {
  it('follows the first declared view', () => {
    const selection = defaultSelection(graph);

    expect([...selection.nodeKinds]).toEqual(['field', 'method']);
    expect([...selection.edgeKinds]).toEqual(['reads', 'writes']);
  });

  it('falls back to every kind present, without containment', () => {
    const selection = defaultSelection({ ...graph, views: undefined });

    expect(selection.edgeKinds.has('contains')).toBe(false);
    expect(selection.edgeKinds.has('calls')).toBe(true);
  });
});

describe('remapKinds', () => {
  it('merges pruned nodes and drops self links', () => {
    const kinds = new Map([
      [linkKey('a.b', 'c.d'), 'reads' as const],
      [linkKey('a.x', 'c.y'), 'writes' as const],
      [linkKey('a.b', 'a.x'), 'calls' as const],
    ]);

    const remapped = remapKinds(kinds, (id) => id.split('.')[0]);

    expect([...remapped]).toEqual([[linkKey('a', 'c'), 'writes']]);
  });
});

describe('featuresOf', () => {
  it('exposes kinds, roles, locations and numeric attributes', () => {
    const features = featuresOf(graph);

    expect(features['kind.text']['m::C/x']).toBe('field');
    expect(features['role.text']['m::C/x']).toBe('data');
    expect(features['role.text']['m::C/run']).toBe('transformation');
    expect(features['category.text']['m']).toBe('Module');
    expect(features['file.text']['m']).toBe('m.py');
    expect(features['lines.number']['m']).toBe(40);
  });
});

describe('fromLegacy', () => {
  const legacy = fromLegacy({
    name: 'old',
    relation: { 'pkg.mod': ['pkg.other', 'pkg.other::helper', 'pkg.other::MAX'], 'pkg.other': [] },
    classes: { 'pkg.other::Cls': ['pkg.other::Cls/run'] },
    features: {
      'category.text': { 'pkg.other::MAX': 'Constant' },
      'lines.number': { 'pkg.mod': 12 },
    },
  });
  const byId = new Map(legacy.nodes.map((node) => [node.id, node]));

  it('infers kinds and parents from the id convention', () => {
    expect(byId.get('pkg.mod')?.kind).toBe('module');
    expect(byId.get('pkg.other::helper')?.kind).toBe('function');
    expect(byId.get('pkg.other::Cls')?.kind).toBe('type');
    expect(byId.get('pkg.other::Cls/run')).toMatchObject({ kind: 'method', parent: 'pkg.other::Cls' });
    expect(byId.get('pkg.other::MAX')?.attrs).toEqual({ constant: true });
  });

  it('turns adjacencies into imports and classes into containment', () => {
    expect(legacy.edges).toContainEqual({ source: 'pkg.mod', target: 'pkg.other', kind: 'imports' });
    expect(legacy.edges).toContainEqual({ source: 'pkg.other::Cls', target: 'pkg.other::Cls/run', kind: 'contains' });
    expect(byId.get('pkg.mod')?.attrs).toEqual({ lines: 12 });
  });

  it('keeps isolated nodes visible, as relation.json listed them', () => {
    const { adjacency } = selectEdges(legacy, defaultSelection(legacy));

    expect(adjacency['pkg.other']).toEqual([]);
  });
});

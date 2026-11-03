import { describe, expect, it } from 'vitest';

import { type CodeEdge, type CodeGraph, type CodeNode, type EdgeKind, type NodeKind, SCHEMA } from '../graph/code-graph';
import { type Block, type Params } from './block';
import { regroup, tokens } from './blocks/dop';
import { createBlock, seedBlocks, stageOfBlock, viewBlocks } from './registry';
import { moveWithin, runPipeline, withoutClosedStructure } from './pipeline';

const node = (id: string, kind: NodeKind, parent: string | null = null, extra: Partial<CodeNode> = {}): CodeNode => ({
  id,
  kind,
  name: id.split(/[/:.]/).pop() ?? id,
  parent,
  ...extra,
});
const edge = (source: string, target: string, kind: EdgeKind, extra: Partial<CodeEdge> = {}): CodeEdge => ({ source, target, kind, ...extra });

/** One type holding two unrelated clusters of fields: position (x, y) and style (color, width). */
const shapes = (): CodeGraph => ({
  schema: SCHEMA,
  meta: { name: 'shapes' },
  nodes: [
    node('m', 'module'),
    node('m::Shape', 'class', 'm'),
    ...['x', 'y', 'color', 'width', 'unused'].map((name) => node(`m::Shape/${name}`, 'field', 'm::Shape')),
    ...['move_to', 'distance', 'paint', 'outline'].map((name) => node(`m::Shape/${name}`, 'method', 'm::Shape')),
    node('m::main', 'function', 'm'),
    node('lib', 'module', null, { origin: 'external' }),
  ],
  edges: [
    edge('m::Shape/move_to', 'm::Shape/x', 'writes'),
    edge('m::Shape/move_to', 'm::Shape/y', 'writes'),
    edge('m::Shape/distance', 'm::Shape/x', 'reads'),
    edge('m::Shape/distance', 'm::Shape/y', 'reads'),
    edge('m::Shape/paint', 'm::Shape/color', 'reads'),
    edge('m::Shape/paint', 'm::Shape/width', 'reads'),
    edge('m::Shape/outline', 'm::Shape/color', 'reads'),
    edge('m::Shape/outline', 'm::Shape/width', 'reads', { count: 3, confidence: 'heuristic' }),
    edge('m::main', 'm::Shape/move_to', 'calls'),
    edge('m::main', 'm::Shape/paint', 'calls'),
    edge('m::main', 'lib', 'imports'),
  ],
});

const apply = (graph: CodeGraph, type: string, params: Params = {}) => runPipeline(graph, [createBlock(type, params)]);
const ids = (graph: CodeGraph) => graph.nodes.map((n) => n.id).sort();

describe('filter blocks', () => {
  it('keeps the chosen node kinds and the links between them', () => {
    const { graph } = apply(shapes(), 'node-kinds', { kinds: ['field', 'method'] });

    expect(graph.nodes.every((n) => n.kind === 'field' || n.kind === 'method')).toBe(true);
    expect(graph.edges.every((e) => e.kind === 'reads' || e.kind === 'writes')).toBe(true);
  });

  it('reparents to the nearest kept ancestor', () => {
    const { graph } = apply(shapes(), 'node-kinds', { kinds: ['module', 'field'] });

    expect(graph.nodes.find((n) => n.id === 'm::Shape/x')?.parent).toBe('m');
  });

  it('keeps the chosen edge kinds, and can drop heuristic ones', () => {
    const reads = apply(shapes(), 'edge-kinds', { kinds: ['reads'], exactOnly: false }).graph;
    const exact = apply(shapes(), 'edge-kinds', { kinds: ['reads'], exactOnly: true }).graph;

    expect(reads.edges.every((e) => e.kind === 'reads')).toBe(true);
    expect(reads.edges).toHaveLength(6);
    expect(exact.edges).toHaveLength(5);
  });

  it('selects and excludes by pattern, with groups', () => {
    const { graph } = apply(shapes(), 'select-nodes', {
      selected: ['m::Shape/*'],
      excluded: ['@cold'],
      groups: { cold: ['*/unused', '*/outline'] },
    });

    expect(ids(graph)).toEqual(['m::Shape/color', 'm::Shape/distance', 'm::Shape/move_to', 'm::Shape/paint', 'm::Shape/width', 'm::Shape/x', 'm::Shape/y']);
  });

  it('drops isolated nodes with a minimum degree', () => {
    const { graph } = apply(shapes(), 'min-degree', { minDegree: 1 });

    expect(ids(graph)).not.toContain('m::Shape/unused');
    expect(ids(graph)).toContain('m::Shape/x');
  });

  it('drops light links', () => {
    const { graph } = apply(shapes(), 'min-edge-count', { minCount: 2 });

    expect(graph.edges.filter((e) => e.kind !== 'contains')).toHaveLength(1);
  });

  it('keeps the neighbourhood of a node in the asked direction', () => {
    const out = apply(shapes(), 'neighborhood', { focus: 'm::main', depth: 1, direction: 'out' }).graph;
    const incoming = apply(shapes(), 'neighborhood', { focus: 'm::Shape/x', depth: 1, direction: 'in' }).graph;

    expect(ids(out)).toEqual(['lib', 'm::Shape/move_to', 'm::Shape/paint', 'm::main']);
    expect(ids(incoming)).toEqual(['m::Shape/distance', 'm::Shape/move_to', 'm::Shape/x']);
  });

  it('reports an unknown focus node and lets the graph through', () => {
    const result = apply(shapes(), 'neighborhood', { focus: 'nope' });

    expect(result.steps[0].error).toContain('nope');
    expect(result.graph.nodes).toHaveLength(shapes().nodes.length);
  });

  it('collapses deep ids into their ancestor, summing the links', () => {
    const graph: CodeGraph = {
      schema: SCHEMA,
      meta: { name: 'deep' },
      nodes: [node('a.b.c', 'module'), node('a.b.d', 'module'), node('a.x.y', 'module'), node('a.x.z', 'module')],
      edges: [edge('a.b.c', 'a.x.y', 'imports'), edge('a.b.d', 'a.x.z', 'imports', { count: 2 }), edge('a.b.c', 'a.b.d', 'imports')],
    };

    const collapsed = apply(graph, 'collapse-depth', { depth: 2 }).graph;

    expect(ids(collapsed)).toEqual(['a.b', 'a.x']);
    expect(collapsed.edges).toEqual([{ source: 'a.b', target: 'a.x', kind: 'imports', count: 3 }]);
  });
});

describe('clustering blocks', () => {
  it('writes the community of every node', () => {
    const { graph, steps } = apply(shapes(), 'communities', { resolution: 1 });
    const cluster = (id: string) => graph.nodes.find((n) => n.id === id)?.attrs?.['cluster'];

    expect(cluster('m::Shape/x')).toBe(cluster('m::Shape/y'));
    expect(cluster('m::Shape/unused')).toBe('isolated');
    expect(steps[0].info).toContain('clusters');
  });

  it('lifts members to their module or type', () => {
    const byModule = apply(shapes(), 'contract', { by: 'module' }).graph;
    const byType = apply(shapes(), 'contract', { by: 'type' }).graph;

    expect(ids(byModule)).toEqual(['lib', 'm']);
    expect(ids(byType)).toEqual(['lib', 'm', 'm::Shape', 'm::main']);
    expect(byType.edges.find((e) => e.source === 'm::main' && e.target === 'm::Shape')).toMatchObject({ kind: 'calls', count: 2 });
  });

  it('merges nodes by cluster into new nodes', () => {
    const clustered = apply(shapes(), 'communities', { resolution: 1 }).graph;

    const { graph } = runPipeline(clustered, [createBlock('contract', { by: 'cluster' })]);

    expect(graph.nodes.some((n) => n.id.startsWith('cluster.c1'))).toBe(true);
    expect(graph.nodes.length).toBeLessThan(clustered.nodes.length);
  });
});

describe('data-oriented regrouping', () => {
  const group = (graph: CodeGraph, field: string) =>
    graph.nodes.find((n) => n.attrs?.['from'] === field)?.parent;

  it('splits a type holding two unrelated clusters of fields', () => {
    const { graph, before, after } = regroup(shapes(), { writeWeight: 2, exactOnly: false, resolution: 1, minSimilarity: 0.1 });

    expect(group(graph, 'm::Shape/x')).toBe(group(graph, 'm::Shape/y'));
    expect(group(graph, 'm::Shape/color')).toBe(group(graph, 'm::Shape/width'));
    expect(group(graph, 'm::Shape/x')).not.toBe(group(graph, 'm::Shape/color'));
    expect(group(graph, 'm::Shape/unused')).toBe('proposed::Unused');
    expect(after.cohesion).toBeGreaterThan(before.cohesion);
    expect(after.modularity).toBeGreaterThan(before.modularity);
  });

  it('gives each transformation to the group of its data and keeps the calls', () => {
    const { graph } = regroup(shapes(), { writeWeight: 2, exactOnly: false, resolution: 1, minSimilarity: 0.1 });
    const moved = (original: string) => graph.nodes.find((n) => n.attrs?.['from'] === original);

    expect(moved('m::Shape/move_to')?.parent).toBe(moved('m::Shape/x')?.parent);
    expect(moved('m::main')?.kind).toBe('function');
    expect(graph.edges.filter((e) => e.source === moved('m::main')?.id && e.kind === 'calls')).toHaveLength(2);
    expect(graph.views).toBeUndefined();
  });

  it('runs as a block and reports its metrics', () => {
    const { graph, steps } = apply(shapes(), 'dop-regroup');

    expect(graph.nodes.some((n) => n.id === 'proposed')).toBe(true);
    expect(steps[0].info).toContain('cohesion');
  });

  it('splits identifiers into words', () => {
    expect(tokens('fooBar_baz2')).toEqual(['foo', 'bar', 'baz2']);
  });
});

describe('runPipeline', () => {
  it('chains blocks in order, skipping disabled ones', () => {
    const blocks: Block[] = [
      createBlock('select-nodes', { excluded: ['lib'] }),
      { ...createBlock('node-kinds', { kinds: ['module'] }), enabled: false },
      createBlock('min-degree', { minDegree: 1 }),
    ];

    const { graph, steps } = runPipeline(shapes(), blocks);

    expect(steps.map((s) => s.nodes)).toEqual([steps[0].nodes, steps[0].nodes, steps[2].nodes]);
    expect(ids(graph)).not.toContain('lib');
    expect(ids(graph)).toContain('m::Shape/x');
  });

  it('reports an unknown block type without failing', () => {
    const { steps, graph } = runPipeline(shapes(), [{ id: 'x', type: 'nope', enabled: true, params: {} }]);

    expect(steps[0].error).toContain('nope');
    expect(graph.nodes).toHaveLength(shapes().nodes.length);
  });
});

describe('seedBlocks', () => {
  it('starts from the project rules, the first view and a depth collapse', () => {
    const graph: CodeGraph = { ...shapes(), views: [{ name: 'flow', nodeKinds: ['field'], edgeKinds: ['reads'] }] };

    const blocks = seedBlocks(graph, { excluded: ['x.*'] });

    expect(blocks.map((b) => b.type)).toEqual(['select-nodes', 'node-kinds', 'edge-kinds', 'auto-detail']);
    expect(viewBlocks(undefined)).toEqual([]);
    expect(viewBlocks({ nodeKinds: ['module'], edgeKinds: [] }).map((b) => b.type)).toEqual(['node-kinds', 'edge-kinds']);
  });

  it('only collapses graphs without a view', () => {
    expect(seedBlocks(shapes()).map((b) => b.type)).toEqual(['auto-detail']);
  });
});

describe('stages', () => {
  it('puts the relations in one stage and the filters in the other', () => {
    expect(['node-kinds', 'edge-kinds', 'contract', 'communities', 'dop-regroup'].map(stageOfBlock)).toEqual(Array(5).fill('relations'));
    expect(['select-nodes', 'min-degree', 'min-edge-count', 'neighborhood', 'collapse-depth'].map(stageOfBlock)).toEqual(Array(5).fill('filter'));
  });

  it('moves a block among those of its stage only', () => {
    const [a, b, c, d] = ['node-kinds', 'min-degree', 'edge-kinds', 'collapse-depth'].map((type) => createBlock(type));
    const relations = (block: { type: string }) => stageOfBlock(block.type) === 'relations';

    expect(moveWithin([a, b, c, d], c.id, -1, relations)).toEqual([c, b, a, d]);
    expect(moveWithin([a, b, c, d], a.id, 1, relations)).toEqual([c, b, a, d]);
    expect(moveWithin([a, b, c, d], a.id, -1, relations)).toEqual([a, b, c, d]);
    expect(moveWithin([a, b, c, d], b.id, 1, (block) => !relations(block))).toEqual([a, d, c, b]);
  });
});

describe('closed structure when the pipeline runs in stages', () => {
  it('drops the stand-ins of closed folders from a view of data and operations', () => {
    const nodes = ['a', 'b', 'c', 'd'].flatMap((folder) => [node(`${folder}`, 'package'), node(`${folder}.f`, 'function', folder), node(`${folder}.g`, 'method', folder)]);
    const graph: CodeGraph = { schema: SCHEMA, meta: { name: 'x' }, nodes, edges: [edge('a.f', 'b.g', 'calls')] };
    const blocks: Block[] = [
      { id: 'k', type: 'node-kinds', enabled: true, params: { kinds: ['function', 'method'] } },
      { id: 'd', type: 'auto-detail', enabled: true, params: { budget: 4 } },
    ];
    // as the service runs it: the kinds in a first stage, the level of detail in the second
    const first = runPipeline(graph, blocks.slice(0, 1));
    const second = runPipeline(first.graph, blocks.slice(1));
    expect(second.graph.nodes.some((candidate) => candidate.kind === 'package')).toBe(true);
    const shown = withoutClosedStructure(second.graph, blocks);
    expect(shown.nodes.some((candidate) => candidate.kind === 'package')).toBe(false);
  });
});

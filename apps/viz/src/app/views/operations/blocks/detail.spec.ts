import { describe, expect, it } from 'vitest';

import { type CodeEdge, type CodeGraph, type CodeNode, type EdgeKind, type NodeKind, SCHEMA } from '../../../graph/model/code-graph';
import { runPipeline } from '../pipeline';
import { createBlock } from '../registry';

const node = (id: string, kind: NodeKind, parent: string | null = null): CodeNode => ({ id, kind, name: id, parent });
const edge = (source: string, target: string, kind: EdgeKind = 'calls', count = 1): CodeEdge => ({ source, target, kind, count });

/** `app` holds 3 files of 5 functions each, `lib` one file of 2; every function of `app` calls `lib.u::helper`. */
function project(): CodeGraph {
  const nodes: CodeNode[] = [node('app', 'package'), node('lib', 'package')];
  const edges: CodeEdge[] = [];
  for (const file of ['a', 'b', 'c']) {
    nodes.push(node(`app.${file}`, 'module', 'app'));
    for (let i = 0; i < 5; i++) {
      nodes.push(node(`app.${file}::f${i}`, 'function', `app.${file}`));
      edges.push(edge(`app.${file}::f${i}`, 'lib.u::helper'));
    }
  }
  nodes.push(node('lib.u', 'module', 'lib'), node('lib.u::helper', 'function', 'lib.u'), node('lib.u::other', 'function', 'lib.u'));
  return { schema: SCHEMA, meta: { name: 't' }, nodes, edges };
}

const run = (type: string, params: Record<string, number>) => runPipeline(project(), [createBlock(type, params)]);

describe('auto-detail', () => {
  it('leaves a graph that fits as it is', () => {
    const result = run('auto-detail', { budget: 100 });
    expect(result.graph.nodes).toHaveLength(project().nodes.length);
    expect(result.steps[0].info).toBe('everything fits');
  });

  it('shows no more nodes than the budget and keeps the links between them', () => {
    const { graph } = run('auto-detail', { budget: 6 });
    expect(graph.nodes.length).toBeLessThanOrEqual(6);
    const ids = new Set(graph.nodes.map((n) => n.id));
    expect(graph.edges.every((e) => ids.has(e.source) && ids.has(e.target))).toBe(true);
    expect(graph.edges.length).toBeGreaterThan(0);
  });

  it('says how many nodes a closed one stands for, and sums the links that now join it', () => {
    const { graph } = run('auto-detail', { budget: 2 });
    const app = graph.nodes.find((n) => n.id === 'app');
    // the folder, its three files and their fifteen functions
    expect(app?.attrs?.['members']).toBe(19);
    expect(app?.attrs?.['collapsed']).toBe(true);
    const link = graph.edges.find((e) => e.source === 'app' && e.target === 'lib');
    expect(link?.count).toBe(15);
  });

  it('opens the biggest folder first', () => {
    // two folders; opening `app` costs its three files, opening `lib` only one: with room for five, the big one wins
    const ids = new Set(run('auto-detail', { budget: 5 }).graph.nodes.map((n) => n.id));
    expect(ids.has('app.a')).toBe(true);
    expect(ids.has('lib.u')).toBe(false);
  });

  it('shows everything without a limit', () => {
    expect(run('auto-detail', { budget: 0 }).graph.nodes).toHaveLength(project().nodes.length);
  });

  it('copes with a graph that has lost its folders', () => {
    const flat = { ...project(), nodes: project().nodes.filter((n) => n.kind === 'function') };
    const { graph } = runPipeline(flat, [createBlock('auto-detail', { budget: 3 })]);
    expect(graph.nodes.length).toBeLessThanOrEqual(3);
  });
});

describe('strongest-links', () => {
  const links = (graph: CodeGraph) => graph.edges.filter((e) => e.kind !== 'contains');

  it('keeps the strongest links of each node', () => {
    const graph = project();
    graph.edges.push(edge('app.a::f0', 'app.a::f1', 'calls', 9), edge('app.a::f0', 'app.a::f2', 'calls', 5), edge('app.a::f0', 'app.a::f3', 'calls', 1));
    const kept = runPipeline(graph, [createBlock('strongest-links', { perNode: 2 })]).graph;
    const fromF0 = links(kept).filter((e) => e.source === 'app.a::f0').map((e) => e.target);
    expect(fromF0).toEqual(expect.arrayContaining(['app.a::f1', 'app.a::f2']));
  });

  it('keeps a link that is strong for either of its ends', () => {
    const graph = project();
    graph.edges.push(edge('app.a::f0', 'app.a::f1', 'calls', 9));
    const kept = runPipeline(graph, [createBlock('strongest-links', { perNode: 1 })]).graph;
    expect(links(kept).some((e) => e.source === 'app.a::f0' && e.target === 'app.a::f1')).toBe(true);
  });

  it('leaves the containment alone and drops the links that are weak at both ends', () => {
    const weak = ['t1', 't2', 't3', 't4'].map((target) => edge('h', target, 'calls', 1));
    const strong = ['u1', 'u2', 'u3', 'u4'].flatMap((user) => ['t1', 't2', 't3', 't4'].map((target) => edge(user, target, 'calls', 10)));
    const ids = ['h', 't1', 't2', 't3', 't4', 'u1', 'u2', 'u3', 'u4'];
    const graph: CodeGraph = {
      schema: SCHEMA,
      meta: { name: 't' },
      nodes: ids.map((id) => node(id, 'function')),
      edges: [edge('h', 'u1', 'contains'), ...weak, ...strong],
    };

    const kept = runPipeline(graph, [createBlock('strongest-links', { perNode: 2 })]).graph;

    expect(kept.edges.some((e) => e.kind === 'contains')).toBe(true);
    expect(links(kept).filter((e) => e.source === 'h')).toHaveLength(2);
  });
});

describe('within-clusters', () => {
  const run = (ids: string[]) => runPipeline(project(), [createBlock('within-clusters', { ids })]).graph;

  it('keeps what is inside the listed parts, the parts themselves included', () => {
    const { nodes } = run(['app.a', 'lib']);
    const kept = nodes.map((n) => n.id).sort();
    expect(kept).toContain('app.a');
    expect(kept).toContain('app.a::f3');
    expect(kept).toContain('lib.u::other');
    expect(kept).not.toContain('app.b');
    expect(kept).not.toContain('app.b::f0');
  });

  it('drops the links that leave', () => {
    const { edges, nodes } = run(['app.a']);
    const ids = new Set(nodes.map((n) => n.id));
    expect(edges.every((e) => ids.has(e.source) && ids.has(e.target))).toBe(true);
    expect(edges).toHaveLength(0);
  });

  it('keeps everything without a list', () => {
    expect(run([]).nodes).toHaveLength(project().nodes.length);
  });

  it('gives a closed folder the cluster most of its content belongs to', () => {
    const graph = project();
    const withClusters = { ...graph, nodes: graph.nodes.map((n) => (n.kind === 'function' ? { ...n, attrs: { cluster: n.id.startsWith('app') ? 'c1' : 'c2' } } : n)) };

    const result = runPipeline(withClusters, [createBlock('auto-detail', { budget: 4 })]);

    const closed = result.graph.nodes.filter((n) => n.attrs?.['collapsed']);
    expect(closed.length).toBeGreaterThan(0);
    for (const n of closed) expect(n.attrs?.['cluster'], n.id).toBe(n.id.startsWith('app') ? 'c1' : 'c2');
  });

  it('leaves out the closed folders when the view shows no folder', () => {
    const shown = runPipeline(project(), [createBlock('node-kinds', { kinds: ['package', 'function'] }), createBlock('auto-detail', { budget: 4 })]);
    const hidden = runPipeline(project(), [createBlock('node-kinds', { kinds: ['function'] }), createBlock('auto-detail', { budget: 4 })]);

    expect(shown.graph.nodes.some((n) => n.attrs?.['collapsed'])).toBe(true);
    expect(hidden.graph.nodes.some((n) => n.attrs?.['collapsed'])).toBe(false);
  });
});


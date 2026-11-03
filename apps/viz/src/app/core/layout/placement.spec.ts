import { describe, expect, it } from 'vitest';

import type { CodeGraph, CodeNode } from '../graph/code-graph';
import { type PlacementOptions, placeGraph } from './placement';

const options: PlacementOptions = { systems: 'auto', depth: 2, unit: 2, gap: 10, minSize: 2, layerOf: {}, groupAttribute: null };

const node = (id: string, kind: CodeNode['kind'] = 'function', attrs: CodeNode['attrs'] = {}): CodeNode => ({ id, kind, attrs });
const graphOf = (nodes: CodeNode[], edges: CodeGraph['edges'] = []): CodeGraph => ({ schema: 'code-graph/3', meta: {} as never, nodes, edges, views: [] });

/** Two folders of three functions each. */
const folders = () => {
  const ids = ['a.m1::f', 'a.m1::g', 'a.m1::h', 'b.m2::f', 'b.m2::g', 'b.m2::h'];
  return graphOf(ids.map((id) => node(id)), [{ source: 'a.m1::f', target: 'b.m2::f', kind: 'calls' }]);
};

describe('placeGraph', () => {
  it('gives every node a place, the same one each time', () => {
    const first = placeGraph(folders(), options);
    const second = placeGraph(folders(), options);

    expect(first.positions.size).toBe(6);
    for (const [id, at] of first.positions) {
      expect(Number.isFinite(at.x + at.y + at.z)).toBe(true);
      expect(second.positions.get(id)).toEqual(at);
    }
  });

  it('puts the nodes of different folders around different centres', () => {
    const placement = placeGraph(folders(), options);

    const a = placement.systemOf('a.m1::f');
    const b = placement.systemOf('b.m2::f');
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(a).not.toBe(b);
    expect(placement.systemOf('a.m1::g')).toBe(a);
  });

  it('keeps a node on the sphere its kind is bound to', () => {
    const graph = graphOf([node('a.m::d', 'field'), node('a.m::op1'), node('a.m::op2'), node('b.n::d', 'field'), node('b.n::op1'), node('b.n::op2')]);

    const placement = placeGraph(graph, { ...options, layerOf: { field: 1, function: 2 } });

    for (const id of ['a.m::d', 'a.m::op1']) {
      const system = placement.systemOf(id)!;
      const at = placement.positions.get(id)!;
      const radius = Math.hypot(at.x - system.center.x, at.y - system.center.y, at.z - system.center.z);
      expect(radius).toBeCloseTo(id.endsWith('::d') ? system.radii[0] : system.radii[1]);
    }
  });

  it('puts the communities on spheres of their own when the clusters are those', () => {
    const graph = graphOf(
      ['x1', 'x2', 'x3', 'y1', 'y2', 'y3'].map((id) => node(id, 'function', { cluster: id.startsWith('x') ? 'X' : 'Y' })),
      [{ source: 'x1', target: 'x2', kind: 'calls' }, { source: 'y1', target: 'y2', kind: 'calls' }],
    );

    const placement = placeGraph(graph, { ...options, systems: 'cluster', groupAttribute: 'cluster' });

    expect(placement.kind).toBe('cluster');
    expect(placement.systemOf('x1')).toBe(placement.systemOf('x3'));
    expect(placement.systemOf('x1')).not.toBe(placement.systemOf('y1'));
  });

  it('draws a closed part at the middle of what is inside it', () => {
    const placement = placeGraph(folders(), options);

    const inside = ['a.m1::f', 'a.m1::g', 'a.m1::h'].map((id) => placement.positions.get(id)!);
    const middle = placement.positionOf('a.m1', true)!;

    expect(middle.x).toBeCloseTo(inside.reduce((sum, at) => sum + at.x, 0) / 3);
    expect(placement.positionOf('a.m1::f')).toEqual(placement.positions.get('a.m1::f'));
  });

  it('is a single system when the graph has nothing to tell apart', () => {
    const placement = placeGraph(graphOf([node('a'), node('b'), node('c')]), options);

    expect(placement.kind).toBe('whole');
    expect(placement.systems).toHaveLength(1);
  });

  it('moves the clusters further apart when given more room', () => {
    const apart = (gap: number) => {
      const { systems } = placeGraph(folders(), { ...options, gap });
      return Math.hypot(systems[0].center.x - systems[1].center.x, systems[0].center.y - systems[1].center.y, systems[0].center.z - systems[1].center.z);
    };

    expect(apart(40)).toBeGreaterThan(apart(10));
  });

  it('keeps the centres of the clusters in one plane when asked', () => {
    const ids = Array.from({ length: 8 }, (_, folder) => Array.from({ length: 4 }, (_, index) => `f${folder}.m::n${index}`)).flat();

    const { systems } = placeGraph(graphOf(ids.map((id) => node(id))), { ...options, flat: true });

    expect(systems.length).toBeGreaterThan(2);
    for (const system of systems) expect(system.center.z).toBeCloseTo(0);
  });
});

import { describe, expect, it } from 'vitest';

import type { ProjectBlock } from '../../clusters/operations/project-block';
import type { CodeEdge, CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { directionsBetween, keptArrangement, placeWithoutTests } from './place-projects';
import { placeTableClusters } from './place-vault';
import { placeGraph } from './place-projects';

const table = (id: string, cluster?: string): CodeNode => ({ id, kind: 'table', name: id, attrs: { cardWidth: 10, cardHeight: 6, ...(cluster ? { cluster } : {}) } });
const reference = (source: string, target: string): CodeEdge => ({ source, target, kind: 'references' });
const options = { unit: 1, spacing: 1, gap: 3, groupAttribute: 'cluster' };

describe('placeTableClusters, with links to other boxes', () => {
  // three tables of a schema: a and b both refer to c; a also refers to a table in a box to one side, b to the other
  const graph: CodeGraph = { schema: 'code-graph/3', meta: { name: 'db', domain: 'database' }, nodes: [table('a'), table('b'), table('c')], edges: [reference('a', 'c'), reference('b', 'c')] };

  for (const side of [1, -1]) {
    it(`sets each table on the side of the box its links lead to (${side > 0 ? 'a right, b left' : 'a left, b right'})`, () => {
      const beyond = [
        { source: 'a', target: 'far', toward: { x: side, y: 0, z: 0 } },
        { source: 'b', target: 'away', toward: { x: -side, y: 0, z: 0 } },
      ];
      const placement = placeTableClusters(graph, options, beyond);
      const [a, b] = [placement.positionOf('a')!, placement.positionOf('b')!];
      expect(Math.sign(a.x - b.x)).toBe(side);
    });
  }
});

describe('directionsBetween', () => {
  const block = (id: string, x: number, y: number): ProjectBlock =>
    ({ id, label: id, languages: [], layer: 0, center: { x, y, z: 0 }, width: 10, height: 10, caption: { lines: [id], lineHeight: 1, band: 1, width: 10 }, depth: 0, nodeCount: 1 }) as ProjectBlock;

  it('tells which way each box stands from each other one', () => {
    const ways = directionsBetween([block('a', 0, 0), block('b', 10, 0), block('c', 0, -20)]);
    expect(ways.get('a')!.get('b')).toEqual({ x: 1, y: 0, z: 0 });
    expect(ways.get('a')!.get('c')).toEqual({ x: 0, y: -1, z: 0 });
    expect(ways.get('b')!.get('a')).toEqual({ x: -1, y: 0, z: 0 });
    expect(ways.get('a')!.has('a')).toBe(false);
  });
});

describe('a data model in a box per schema', () => {
  // two schemas: in each, a chain of tables; one table of each refers to a table of the other schema
  const nodes = [
    ...['a', 'b', 'c', 'd', 'e'].map((name) => table(`sales::${name}`)),
    ...['p', 'q', 'r', 's', 't'].map((name) => table(`stock::${name}`)),
  ];
  const edges = [
    reference('sales::a', 'sales::b'), reference('sales::b', 'sales::c'), reference('sales::c', 'sales::d'), reference('sales::d', 'sales::e'),
    reference('stock::p', 'stock::q'), reference('stock::q', 'stock::r'), reference('stock::r', 'stock::s'), reference('stock::s', 'stock::t'),
    reference('sales::c', 'stock::r'),
  ];
  const graph: CodeGraph = { schema: 'code-graph/3', meta: { name: 'db', domain: 'database' }, nodes, edges };

  it('sets the tables linked to another schema on the side of their box facing it', () => {
    const placement = placeGraph(graph, { ...options, tables: true, systems: 'cluster', depth: 1, minSize: 2, layerOf: {} } as never);
    const [sales, stock] = ['sales', 'stock'].map((id) => placement.blocks.find((block) => block.id === id)!);
    expect(sales).toBeDefined();
    expect(stock).toBeDefined();
    // how far a table stands towards the other box, from the middle of its own
    const towards = (id: string, from: ProjectBlock, to: ProjectBlock): number => {
      const at = placement.positionOf(id)!;
      const [dx, dy] = [to.center.x - from.center.x, to.center.y - from.center.y];
      const length = Math.hypot(dx, dy);
      return ((at.x - from.center.x) * dx + (at.y - from.center.y) * dy) / length;
    };
    // in the half of its box facing the other one (the box drawn tight round its tables pulls them towards its middle)
    expect(towards('sales::c', sales, stock)).toBeGreaterThan(0);
    expect(towards('stock::r', stock, sales)).toBeGreaterThan(0);
  });
});

describe('keptArrangement', () => {
  const block = (id: string, x: number, y: number, layer = 0): ProjectBlock =>
    ({ id, label: id, languages: [], layer, center: { x, y, z: 0 }, width: 10, height: 10, caption: { lines: [id], lineHeight: 1, band: 1, width: 10 }, depth: 0, nodeCount: 1 }) as ProjectBlock;

  it('keeps the boxes where they stood, pushed apart as their new sizes need, the same way from one another', () => {
    const kept = [block('a', 0, 0), block('b', 12, 0, 1), block('c', 0, -20)];
    // a grew wide: it now overlaps b
    const arrangement = keptArrangement([{ id: 'a', width: 30, height: 10 }, { id: 'b', width: 10, height: 10 }, { id: 'c', width: 10, height: 10 }], kept, 2);
    const [a, b, c] = ['a', 'b', 'c'].map((id) => arrangement.centers.get(id)!);
    expect(b.x - a.x).toBeGreaterThanOrEqual((30 + 10) / 2 + 2 - 1e-6);
    // still side by side, and c still under a
    expect(Math.abs(b.y - a.y)).toBeLessThan(1e-6);
    expect(c.y).toBeLessThan(a.y);
    expect(arrangement.layers.get('b')).toBe(1);
  });
});

describe('a data model in a box per schema, its boxes arranged', () => {
  // four schemas, each a little chain; links across them in a ring that a plain arrangement crosses
  const schemas = ['alpha', 'beta', 'gamma', 'delta'];
  const nodes = schemas.flatMap((schema) => ['x', 'y', 'z'].map((name) => table(`${schema}::${name}`)));
  const edges = [
    ...schemas.flatMap((schema) => [reference(`${schema}::x`, `${schema}::y`), reference(`${schema}::y`, `${schema}::z`)]),
    reference('alpha::x', 'gamma::x'), reference('alpha::z', 'gamma::z'), reference('beta::x', 'delta::x'), reference('beta::z', 'delta::z'), reference('gamma::y', 'beta::y'),
  ];
  const graph: CodeGraph = { schema: 'code-graph/3', meta: { name: 'db', domain: 'database' }, nodes, edges };
  const layout = { ...options, tables: true, systems: 'cluster', depth: 1, minSize: 2, layerOf: {} } as never;
  const across = edges.filter((edge) => edge.source.split('::')[0] !== edge.target.split('::')[0]);
  const lengthOf = (positionOf: (id: string) => { x: number; y: number } | undefined): number =>
    across.reduce((sum, edge) => {
      const [p, q] = [positionOf(edge.source)!, positionOf(edge.target)!];
      return sum + Math.hypot(p.x - q.x, p.y - q.y);
    }, 0);

  it('makes the links between the schemas no longer than the first arrangement did, the boxes apart', () => {
    const first = placeWithoutTests(graph, layout, new Map());
    const placement = placeGraph(graph, layout);
    expect(lengthOf((id) => placement.positionOf(id))).toBeLessThanOrEqual(lengthOf((id) => first.positionOf(id)) + 1e-6);
    const boxes = placement.blocks;
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        const apart = Math.abs(a.center.x - b.center.x) >= (a.width + b.width) / 2 - 1e-6 || Math.abs(a.center.y - b.center.y) >= (a.height + b.height) / 2 - 1e-6;
        expect(apart).toBe(true);
      }
    }
  });
});

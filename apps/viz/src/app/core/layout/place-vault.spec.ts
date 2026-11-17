import { describe, expect, it } from 'vitest';

import { enclosingBall } from '../cluster/enclosing-sphere';
import type { CodeEdge, CodeGraph, CodeNode } from '../graph/code-graph';
import { cardReachIn, placeVault, ringAround } from './place-vault';
import { placeGraph } from './placement';

const card = (id: string, vault: string, cluster?: string, width = 10, height = 6): CodeNode => ({
  id,
  kind: 'table',
  name: id,
  attrs: { vault, cardWidth: width, cardHeight: height, ...(cluster ? { cluster } : {}) },
});
const reference = (source: string, target: string): CodeEdge => ({ source, target, kind: 'references' });

/** A vault of `hubs` hubs, each with satellites, a link between each two neighbours with a satellite, and loose tables. */
function vaultOf(hubs: number): CodeGraph {
  const nodes: CodeNode[] = [];
  const edges: CodeEdge[] = [];
  for (let h = 0; h < hubs; h++) {
    nodes.push(card(`hub_${h}`, 'hub', `hub_${h}`, 8, 4));
    for (let s = 0; s < (h * 7) % 9; s++) {
      nodes.push(card(`sat_${h}_${s}`, 'satellite', `hub_${h}`, 6 + ((s * 5) % 11), 4 + (s % 6)));
      edges.push(reference(`sat_${h}_${s}`, `hub_${h}`));
    }
    if (h > 0) {
      nodes.push(card(`link_${h}`, 'link', `link_${h}`, 12, 5), card(`lsat_${h}`, 'satellite', `link_${h}`));
      edges.push(reference(`link_${h}`, `hub_${h - 1}`), reference(`link_${h}`, `hub_${h}`), reference(`lsat_${h}`, `link_${h}`));
    }
    if (h % 4 === 0) nodes.push(card(`other_${h}`, 'other', undefined, 9, 9));
  }
  return { schema: 'code-graph/3', meta: { name: 'dv', domain: 'data-model' }, nodes, edges };
}

const options = { unit: 1, spacing: 1, gap: 3, groupAttribute: 'cluster' };

/** The circle the viewer draws around each cluster, and around each table in none. */
function circles(graph: CodeGraph, positions: ReadonlyMap<string, { x: number; y: number; z: number }>) {
  const groups = new Map<string, CodeNode[]>();
  for (const node of graph.nodes) {
    const key = String(node.attrs?.['cluster'] ?? node.id);
    groups.set(key, [...(groups.get(key) ?? []), node]);
  }
  return [...groups.values()].map((nodes) => enclosingBall(nodes.map((node) => ({ center: positions.get(node.id)!, radius: cardReachIn(node, 1) }))));
}

describe('ringAround', () => {
  it('sets the hub at the middle and keeps the satellites clear of it and of one another', () => {
    const hub = card('hub', 'hub', 'hub', 20, 8);
    const satellites = Array.from({ length: 30 }, (_, index) => card(`s${index}`, 'satellite', 'hub', 4 + (index % 13), 3 + (index % 5)));
    const places = ringAround(hub, satellites, 1, 1);
    expect(places.get('hub')).toEqual({ x: 0, y: 0, z: 0 });
    const all = [hub, ...satellites];
    for (const a of all)
      for (const b of all.filter((other) => other.id > a.id)) {
        const [p, q] = [places.get(a.id)!, places.get(b.id)!];
        expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThanOrEqual(cardReachIn(a, 1) + cardReachIn(b, 1) - 1e-6);
      }
  });
});

describe('placeVault', () => {
  for (const hubs of [1, 3, 12, 40]) {
    it(`lays ${hubs} hubs out in a plane, no sphere of a cluster overlapping another`, () => {
      const graph = vaultOf(hubs);
      const { positions, blocks } = placeVault(graph, options);
      expect(blocks).toEqual([]);
      expect([...positions.values()].every((at) => at.z === 0 && Number.isFinite(at.x + at.y))).toBe(true);
      expect(positions.size).toBe(graph.nodes.length);
      const balls = circles(graph, positions);
      for (let i = 0; i < balls.length; i++)
        for (let j = i + 1; j < balls.length; j++) {
          const [a, b] = [balls[i], balls[j]];
          expect(Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y)).toBeGreaterThan(a.radius + b.radius);
        }
    });
  }

  it('sets a link near the hubs it joins', () => {
    const graph = vaultOf(12);
    const { positions } = placeVault(graph, options);
    const at = (id: string) => positions.get(id)!;
    const distance = (a: string, b: string) => Math.hypot(at(a).x - at(b).x, at(a).y - at(b).y);
    const far = Math.max(...graph.nodes.map((node) => distance('hub_0', node.id)));
    expect(distance('link_1', 'hub_0')).toBeLessThan(far / 2);
  });

  it('is the placement of the graph when asked for', () => {
    const graph = vaultOf(3);
    const placement = placeGraph(graph, { systems: 'auto', depth: 1, unit: 1, gap: 3, minSize: 2, layerOf: {}, groupAttribute: 'cluster', vault: true });
    expect(placement.positions).toEqual(placeVault(graph, options).positions);
  });
});

describe('placeGraph, a Data Vault in layers', () => {
  const inLayer = (node: CodeNode, layer: string): CodeNode => ({ ...node, attrs: { ...node.attrs, vaultLayer: layer } });
  const graph: CodeGraph = {
    schema: 'code-graph/3',
    meta: { name: 'dv', domain: 'data-model' },
    nodes: [
      inLayer(card('stg_customer', 'other'), 'Staging'),
      inLayer(card('hub_customer', 'hub', 'hub_customer'), 'Raw Vault'),
      inLayer(card('sat_customer', 'satellite', 'hub_customer'), 'Raw Vault'),
      inLayer(card('sat_score', 'satellite'), 'Business Vault'),
      inLayer(card('dim_customer', 'other'), 'Information Mart'),
    ],
    edges: [reference('sat_customer', 'hub_customer'), reference('sat_score', 'hub_customer')],
  };

  it('frames each layer in a box, in a row in the order the data flows, each holding its tables', () => {
    const placement = placeGraph(graph, { ...options, vault: true, systems: 'cluster', depth: 1, minSize: 2, layerOf: {} } as never);
    expect(placement.blocks.map((block) => block.label)).toEqual(['Staging', 'Raw Vault', 'Business Vault', 'Information Mart']);
    const xs = placement.blocks.map((block) => block.center.x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    for (const node of graph.nodes) {
      const block = placement.blocks.find((candidate) => candidate.id === node.attrs?.['vaultLayer'])!;
      const at = placement.positionOf(node.id)!;
      expect(Math.abs(at.x - block.center.x)).toBeLessThan(block.width / 2);
      expect(Math.abs(at.y - block.center.y)).toBeLessThan(block.height / 2);
    }
  });

  it('stays as it is when taken on from itself, opening after opening: the layers do not stretch', () => {
    const layered = { ...options, vault: true, systems: 'cluster', depth: 1, minSize: 2, layerOf: {} } as never;
    const width = (positions: ReadonlyMap<string, { x: number }>) => Math.max(...[...positions.values()].map((at) => at.x)) - Math.min(...[...positions.values()].map((at) => at.x));
    // a vault of several clusters, each hub fed by staging and read by a mart: links to the layers on both sides
    const vault = vaultOf(8);
    const big: CodeGraph = {
      ...vault,
      nodes: [
        ...vault.nodes.map((node) => inLayer(node, 'Raw Vault')),
        ...[0, 1, 2, 3, 4, 5, 6, 7].flatMap((h) => [inLayer(card(`stg_${h}`, 'other'), 'Staging'), inLayer(card(`dim_${h}`, 'other'), 'Information Mart')]),
      ],
      edges: [...vault.edges, ...[0, 1, 2, 3, 4, 5, 6, 7].flatMap((h) => [reference(`hub_${h}`, `stg_${h}`), reference(`dim_${h}`, `hub_${h}`)])],
    };
    let placement = placeGraph(big, layered);
    const first = width(placement.positions);
    for (let opening = 0; opening < 5; opening++) placement = placeGraph(big, { ...(layered as object), seed: placement.positions } as never);
    expect(width(placement.positions)).toBeLessThanOrEqual(first * 1.01);
  });
});

describe('placeGraph, the tables of a data model in clusters', () => {
  const table = (id: string, cluster?: string): CodeNode => ({ id, kind: 'table', name: id, attrs: { cardWidth: 10, cardHeight: 6, ...(cluster ? { cluster } : {}) } });
  const graph: CodeGraph = {
    schema: 'code-graph/3',
    meta: { name: 'db', domain: 'data-model' },
    nodes: [table('orders', 'sales'), table('customers', 'sales'), table('lines', 'sales'), table('stock', 'stock'), table('items', 'stock'), table('log')],
    edges: [reference('orders', 'customers'), reference('lines', 'orders'), reference('stock', 'items'), reference('lines', 'items')],
  };

  it('puts no box around the groups, and keeps the circles of the groups apart, each table left of those it refers to', () => {
    const placement = placeGraph(graph, { ...options, tables: true, systems: 'cluster', depth: 1, minSize: 2, layerOf: {} } as never);
    expect(placement.blocks).toEqual([]);
    const [sales, stock] = ['sales', 'stock'].map((group) =>
      enclosingBall(graph.nodes.filter((node) => node.attrs?.['cluster'] === group).map((node) => ({ center: placement.positionOf(node.id)!, radius: cardReachIn(node, 1) }))),
    );
    expect(Math.hypot(sales.center.x - stock.center.x, sales.center.y - stock.center.y)).toBeGreaterThanOrEqual(sales.radius + stock.radius);
    expect(placement.positionOf('orders')!.x).toBeLessThan(placement.positionOf('customers')!.x);
  });
});

describe('placeVault, taken on from an earlier placement', () => {
  const graph = vaultOf(9);

  it('puts back the clusters of a placement seen before, moved and turned, and keeps them apart', () => {
    const first = placeVault(graph, options);
    // the same placement, moved and turned a quarter
    const seed = new Map([...first.positions].map(([id, at]) => [id, { x: 500 - at.y, y: 200 + at.x, z: 0 }] as const));
    const again = placeVault(graph, { ...options, seed });
    // where it is laid out from now: near the seed, not where it would be worked out afresh
    const [a, b] = [again.positions.get('hub_0')!, seed.get('hub_0')!];
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(Math.hypot(first.positions.get('hub_0')!.x - b.x, first.positions.get('hub_0')!.y - b.y));
    const balls = circles(graph, again.positions);
    for (const [i, p] of balls.entries()) for (const q of balls.slice(i + 1)) expect(Math.hypot(p.center.x - q.center.x, p.center.y - q.center.y)).toBeGreaterThanOrEqual(p.radius + q.radius + options.gap - 1e-3);
  });

  it('works a cluster out anew when it changed, the others taken back', () => {
    const first = placeVault(graph, options);
    const seed = new Map(first.positions);
    seed.delete('sat_1_0');
    const again = placeVault(graph, { ...options, seed });
    expect(again.positions.size).toBe(first.positions.size);
    expect([...again.positions.values()].every((at) => Number.isFinite(at.x + at.y))).toBe(true);
  });
});

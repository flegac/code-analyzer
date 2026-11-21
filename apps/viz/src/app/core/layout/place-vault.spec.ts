import { describe, expect, it } from 'vitest';

import { enclosingBall } from '../cluster/enclosing-sphere';
import type { CodeEdge, CodeGraph, CodeNode } from '../graph/code-graph';
import { cardReachIn, gridDiscs, orderRings, placeTableClusters, placeVault, ringAround, shortenLinks, spreadOnGrid, vaultExtent, vaultGrid } from './place-vault';
import { CLUSTER_BAND, CLUSTER_BOX_MARGIN, cardsExtent } from './place-tables';
import { placeGraph } from './placement';
import type { Disc, UntangledLink } from './untangle';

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
  return { schema: 'code-graph/3', meta: { name: 'dv', domain: 'database' }, nodes, edges };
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

describe('shortenLinks', () => {
  it('brings the linked circles nearer along their links, keeping every circle clear', () => {
    const disc = (id: string, x: number, y: number): Disc => ({ id, radius: 6, offsets: new Map(), x, y });
    const discs = [disc('a', 0, 0), disc('b', 100, 0), disc('c', 0, 100)];
    const weights = new Map([
      ['a', new Map([['b', 5]])],
      ['b', new Map([['a', 5]])],
      ['c', new Map<string, number>()],
    ]);
    shortenLinks(discs, weights, 3);

    expect(Math.hypot(discs[1].x - discs[0].x, discs[1].y - discs[0].y)).toBeLessThan(100);
    for (let i = 0; i < discs.length; i++)
      for (let j = i + 1; j < discs.length; j++)
        expect(Math.hypot(discs[j].x - discs[i].x, discs[j].y - discs[i].y)).toBeGreaterThanOrEqual(discs[i].radius + discs[j].radius + 3 - 1e-6);
  });
});

describe('placeGraph, a Data Vault in layers', () => {
  const inLayer = (node: CodeNode, layer: string): CodeNode => ({ ...node, attrs: { ...node.attrs, vaultLayer: layer } });
  const graph: CodeGraph = {
    schema: 'code-graph/3',
    meta: { name: 'dv', domain: 'database' },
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

  it('aligns the tops and the bottoms of the layer boxes on one line', () => {
    const placement = placeGraph(graph, { ...options, vault: true, systems: 'cluster', depth: 1, minSize: 2, layerOf: {} } as never);
    const heights = new Set(placement.blocks.map((block) => block.height));
    expect(heights.size).toBe(1);
    const tops = new Set(placement.blocks.map((block) => block.center.y + block.height / 2));
    const bottoms = new Set(placement.blocks.map((block) => block.center.y - block.height / 2));
    expect(tops.size).toBe(1);
    expect(bottoms.size).toBe(1);
  });

  it('puts the cards of each layer on one grid, the same step for every layer', () => {
    const many: CodeGraph = {
      ...graph,
      nodes: [
        inLayer(card('stg_a', 'other'), 'Staging'),
        inLayer(card('stg_b', 'other'), 'Staging'),
        inLayer(card('hub_a', 'hub', 'hub_a'), 'Raw Vault'),
        inLayer(card('sat_a', 'satellite', 'hub_a'), 'Raw Vault'),
        inLayer(card('bv_a', 'other'), 'Business Vault'),
        inLayer(card('bv_b', 'other'), 'Business Vault'),
        inLayer(card('im_a', 'other'), 'Information Mart'),
        inLayer(card('im_b', 'other'), 'Information Mart'),
      ],
      edges: [reference('sat_a', 'hub_a')],
    };
    const placement = placeGraph(many, { ...options, vault: true, systems: 'cluster', depth: 1, minSize: 2, layerOf: {}, grid: 5 } as never);
    // the widest card is 10 wide, so the step asked for (5) is widened to keep two cards from overlapping
    const cell = 10;
    const byLayer = new Map<string, CodeNode[]>();
    for (const node of many.nodes) {
      const layer = String(node.attrs?.['vaultLayer']);
      byLayer.set(layer, [...(byLayer.get(layer) ?? []), node]);
    }
    for (const nodes of byLayer.values()) {
      const phase = placement.positionOf(nodes[0].id)!;
      for (const node of nodes.slice(1)) {
        const at = placement.positionOf(node.id)!;
        for (const axis of ['x', 'y'] as const) {
          const steps = (at[axis] - phase[axis]) / cell;
          expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-6);
        }
      }
    }
  });

  it('puts the annexes in a band under the layers of the flow, across the whole row', () => {
    const withAnnex: CodeGraph = {
      ...graph,
      nodes: [...graph.nodes, inLayer(card('map_customer', 'other'), 'Other')],
    };
    const placement = placeGraph(withAnnex, { ...options, vault: true, systems: 'cluster', depth: 1, minSize: 2, layerOf: {} } as never);
    const [annex, ...flow] = ['Other', ...placement.blocks.filter((block) => block.id !== 'Other').map((block) => block.id)].map(
      (id) => placement.blocks.find((block) => block.id === id)!,
    );
    const left = Math.min(...flow.map((block) => block.center.x - block.width / 2));
    const right = Math.max(...flow.map((block) => block.center.x + block.width / 2));
    expect(annex.center.y + annex.height / 2).toBeLessThan(Math.min(...flow.map((block) => block.center.y - block.height / 2)));
    expect(annex.center.x - annex.width / 2).toBeCloseTo(left);
    expect(annex.center.x + annex.width / 2).toBeCloseTo(right);
    const at = placement.positionOf('map_customer')!;
    expect(Math.abs(at.x - annex.center.x)).toBeLessThan(annex.width / 2);
    expect(Math.abs(at.y - annex.center.y)).toBeLessThan(annex.height / 2);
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
    // bringing the layers against one another may use some of the room they have spare, once, and no more afterwards
    const settled = width(placement.positions);
    expect(settled).toBeLessThanOrEqual(first * 1.02);
    for (let opening = 0; opening < 3; opening++) placement = placeGraph(big, { ...(layered as object), seed: placement.positions } as never);
    expect(width(placement.positions)).toBeCloseTo(settled, 6);
  });
});

describe('placeGraph, the tables of a data model in clusters', () => {
  const table = (id: string, cluster?: string): CodeNode => ({ id, kind: 'table', name: id, attrs: { cardWidth: 10, cardHeight: 6, ...(cluster ? { cluster } : {}) } });
  const graph: CodeGraph = {
    schema: 'code-graph/3',
    meta: { name: 'db', domain: 'database' },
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

describe('vaultGrid', () => {
  it('is off when no grid is asked for', () => {
    expect(vaultGrid(vaultOf(3).nodes, 1, 0)).toBe(0);
  });

  it('is never narrower than the biggest card, so two cards on neighbouring lines never overlap', () => {
    const nodes = vaultOf(9).nodes;
    const widest = Math.max(...nodes.map((node) => Math.max(Number(node.attrs?.['cardWidth']), Number(node.attrs?.['cardHeight']))));
    expect(vaultGrid(nodes, 1, 2)).toBe(widest);
    expect(vaultGrid(nodes, 1, widest + 5)).toBe(widest + 5);
  });
});

describe('gridDiscs', () => {
  const size = { width: 4, height: 4 };
  const place = (id: string, x: number, y: number, radius: number, offsets: [string, number, number][]): Disc => ({
    id,
    radius,
    offsets: new Map(offsets.map(([member, ox, oy]) => [member, { x: ox, y: oy, z: 0 }] as const)),
    x,
    y,
  });

  it('puts the cards and the circles on the lines of the grid, and keeps the circles apart', () => {
    const cell = 6;
    const discs = [
      place('a', 1.5, -2.5, 3, [
        ['a0', 0, 0],
        ['a1', 3, -2],
        ['a2', -2, 3],
      ]),
      place('b', -4, 3.3, 2, [['b0', 1.1, -0.7]]),
      place('c', 40, 40, 2, [['c0', 0, 0]]),
    ];
    gridDiscs(discs, 2, cell, () => size);
    const onLines = (value: number) => expect(Math.abs(value / cell - Math.round(value / cell))).toBeLessThan(1e-9);
    for (const disc of discs) {
      onLines(disc.x);
      onLines(disc.y);
      for (const at of disc.offsets.values()) {
        onLines(at.x);
        onLines(at.y);
      }
    }
    for (let i = 0; i < discs.length; i++)
      for (let j = i + 1; j < discs.length; j++) {
        const [a, b] = [discs[i], discs[j]];
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.radius + b.radius + 2 - 1e-6);
      }
  });

  it('puts no card of a circle on another', () => {
    const disc = place('a', 0, 0, 3, [
      ['a0', 0, 0],
      ['a1', 0.4, 0.2],
      ['a2', -0.3, 0.1],
      ['a3', 0.1, -0.4],
    ]);
    gridDiscs([disc], 1, 5, () => size);
    const cards = [...disc.offsets.values()];
    for (let i = 0; i < cards.length; i++)
      for (let j = i + 1; j < cards.length; j++) {
        const [a, b] = [cards[i], cards[j]];
        expect(Math.abs(a.x - b.x) >= size.width || Math.abs(a.y - b.y) >= size.height).toBe(true);
      }
  });
});

describe('orderRings', () => {
  const size = { width: 2, height: 2 };
  const sizeOf = (id: string) => (id.startsWith('big') ? { width: 6, height: 6 } : size);
  const place = (id: string, x: number, y: number, radius: number, offsets: [string, number, number][]): Disc => ({
    id,
    radius,
    offsets: new Map(offsets.map(([member, ox, oy]) => [member, { x: ox, y: oy, z: 0 }] as const)),
    x,
    y,
  });
  const link = (source: string, target: string): UntangledLink => ({ source, target });
  const ringOf = () => place('g', 0, 0, 6, [['hub', 0, 0], ['s1', -4, 0], ['s2', 4, 0]]);
  const apart = (): [Disc, Disc] => [place('l', -40, 20, 2, [['l0', 0, 0]]), place('r', 40, 20, 2, [['r0', 0, 0]])];

  it('turns the satellites of a ring to the places that face where their links lead, the hub keeping the middle', () => {
    const ring = ringOf();
    const [left, right] = apart();
    expect(orderRings([ring, left, right], [link('s1', 'r0'), link('s2', 'l0')], () => size, 1)).toBe(true);

    expect(ring.offsets.get('hub')).toEqual({ x: 0, y: 0, z: 0 });
    // each satellite now stands on the side of the table it leads to
    expect(ring.offsets.get('s1')!.x).toBeGreaterThan(0);
    expect(ring.offsets.get('s2')!.x).toBeLessThan(0);
  });

  it('leaves the ring as it is when its links cross nothing more', () => {
    const ring = ringOf();
    const [left, right] = apart();
    expect(orderRings([ring, left, right], [link('s1', 'l0'), link('s2', 'r0')], () => size, 1)).toBe(false);
    expect(ring.offsets.get('s1')).toEqual({ x: -4, y: 0, z: 0 });
  });

  it('keeps a card where it is when the place it would take would grow its circle into another', () => {
    // a big card at an inner place, a small one beyond it: swapping them is best for the links, but the circle would grow
    const ring = place('g', 0, 0, 10, [['hub', 0, 0], ['big', -4, 0], ['small', 5, 0]]);
    const near = place('n', 11.1, 0, 1.5, [['n0', 0, 0]]);
    const [left, right] = apart();

    expect(orderRings([ring, near, left, right], [link('big', 'r0'), link('small', 'l0')], sizeOf, 1)).toBe(false);
    expect(ring.offsets.get('big')).toEqual({ x: -4, y: 0, z: 0 });
  });

  it('keeps the cards of a ring on the lines of the grid', () => {
    const ring = place('g', 0, 0, 12, [['hub', 0, 0], ['s1', -6, 0], ['s2', 6, 0]]);
    const [left, right] = apart();
    expect(orderRings([ring, left, right], [link('s1', 'r0'), link('s2', 'l0')], () => size, 1)).toBe(true);
    for (const at of ring.offsets.values()) {
      expect(Math.abs(at.x / 6 - Math.round(at.x / 6))).toBeLessThan(1e-9);
      expect(Math.abs(at.y / 6 - Math.round(at.y / 6))).toBeLessThan(1e-9);
    }
  });
});

describe('placeVault on a grid', () => {
  it('puts every card of every cluster on the lines of the grid, and keeps the circles apart', () => {
    const graph = vaultOf(9);
    const cell = vaultGrid(graph.nodes, 1, 6);
    const { positions } = placeVault(graph, { ...options, grid: 6 });
    for (const at of positions.values()) {
      expect(Math.abs(at.x / cell - Math.round(at.x / cell))).toBeLessThan(1e-9);
      expect(Math.abs(at.y / cell - Math.round(at.y / cell))).toBeLessThan(1e-9);
    }
    const balls = circles(graph, positions);
    for (let i = 0; i < balls.length; i++)
      for (let j = i + 1; j < balls.length; j++) {
        const [a, b] = [balls[i], balls[j]];
        expect(Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y)).toBeGreaterThanOrEqual(a.radius + b.radius);
      }
  });

  it('puts the cards on the lines when a grid is asked for, and anywhere without one', () => {
    const graph = vaultOf(9);
    const cell = vaultGrid(graph.nodes, 1, 6);
    const free = placeVault(graph, options);
    const onGrid = placeVault(graph, { ...options, grid: 6 });
    const offLines = (positions: ReadonlyMap<string, { x: number; y: number; z: number }>) =>
      [...positions.values()].filter((at) => Math.abs(at.x / cell - Math.round(at.x / cell)) > 1e-9).length;
    expect(offLines(free.positions)).toBeGreaterThan(0);
    expect(offLines(onGrid.positions)).toBe(0);
  });
});

describe('spreadOnGrid', () => {
  const at = (x: number, y: number) => ({ x, y, halfWidth: 5, halfHeight: 3 });

  it('keeps a ring as it is when each card already has a place of its own', () => {
    const places = spreadOnGrid([at(0, 0), at(20, 0), at(-20, 0)], 20, 2);
    expect(places).toEqual([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: -20, y: 0 }]);
  });

  it('spreads cards that would share a place, leaving places empty rather than moving a card aside', () => {
    const places = spreadOnGrid([at(0, 0), at(6, 0), at(0, 7)], 10, 1)!;
    expect(places).not.toBeNull();
    expect(new Set(places.map((place) => `${place.x},${place.y}`)).size).toBe(3);
    // the order round the middle is kept: the second card stays to the right of the first, the third above it
    expect(places[1].x).toBeGreaterThan(places[0].x);
    expect(places[2].y).toBeGreaterThan(places[0].y);
  });
});

describe('the rectangles round the clusters', () => {
  /** The rectangle the viewer draws round a cluster: its cards and the margin round them. */
  const boxes = (graph: CodeGraph, positions: ReadonlyMap<string, { x: number; y: number; z: number }>) => {
    const groups = new Map<string, CodeNode[]>();
    for (const node of graph.nodes) {
      const key = node.attrs?.['cluster'];
      if (typeof key === 'string') groups.set(key, [...(groups.get(key) ?? []), node]);
    }
    return [...groups].map(([key, nodes]) => {
      const { min, max } = cardsExtent(nodes, positions, 1);
      return { key, minX: min.x - CLUSTER_BOX_MARGIN, maxX: max.x + CLUSTER_BOX_MARGIN, minY: min.y - CLUSTER_BOX_MARGIN, maxY: max.y + CLUSTER_BOX_MARGIN };
    });
  };
  const disjoint = (graph: CodeGraph, positions: ReadonlyMap<string, { x: number; y: number; z: number }>): void => {
    const all = boxes(graph, positions);
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const [a, b] = [all[i], all[j]];
        expect(a.maxX < b.minX || b.maxX < a.minX || a.maxY < b.minY || b.maxY < a.minY, `${a.key} / ${b.key}`).toBe(true);
      }
  };

  it('do not overlap in a Data Vault', () => {
    for (const hubs of [4, 9, 16]) {
      const graph = vaultOf(hubs);
      disjoint(graph, placeVault(graph, options).positions);
    }
  });

  it('do not overlap in the data model of a database', () => {
    const graph = vaultOf(12);
    disjoint(graph, placeTableClusters(graph, options).positions);
  });
});

describe('the frames of the clusters of a Data Vault, with the band of their title', () => {
  it('keep clear of one another, the band over the cards included, and inside the extent of the layer', () => {
    const graph = vaultOf(12);
    const { positions } = placeVault(graph, options);
    const band = CLUSTER_BAND;
    const frames = new Map<string, { minX: number; maxX: number; minY: number; maxY: number }>();
    for (const node of graph.nodes) {
      const key = node.attrs?.['cluster'];
      if (typeof key !== 'string') continue;
      const at = positions.get(node.id)!;
      const [w, h] = [Number(node.attrs?.['cardWidth']), Number(node.attrs?.['cardHeight'])];
      const frame = frames.get(key) ?? { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
      frames.set(key, { minX: Math.min(frame.minX, at.x - w / 2), maxX: Math.max(frame.maxX, at.x + w / 2), minY: Math.min(frame.minY, at.y - h / 2), maxY: Math.max(frame.maxY, at.y + h / 2) });
    }
    const all = [...frames].map(([key, f]) => ({ key, minX: f.minX - CLUSTER_BOX_MARGIN, maxX: f.maxX + CLUSTER_BOX_MARGIN, minY: f.minY - CLUSTER_BOX_MARGIN, maxY: f.maxY + CLUSTER_BOX_MARGIN + band }));
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const [a, b] = [all[i], all[j]];
        expect(a.maxX < b.minX || b.maxX < a.minX || a.maxY < b.minY || b.maxY < a.minY, `${a.key} / ${b.key}`).toBe(true);
      }
    const extent = vaultExtent(graph.nodes, positions, 1, 'cluster');
    for (const frame of all) expect(frame.maxY).toBeLessThanOrEqual(extent.max.y + 1e-6);
  });
});

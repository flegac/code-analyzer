import { describe, expect, it } from 'vitest';

import { enclosingBall } from '../../clusters/operations/enclosing-sphere';
import { crossesBox } from '../../clusters/operations/segment-box';
import type { CodeEdge, CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { VAULT_BUILD_ORDER, layerRank, vaultBuildRank } from '../../../graph/model/vault';
import { blockAround, cardReachIn, placeTableClusters, placeVault, shortenLinks, spreadAlone, vaultExtent } from './place-vault';
import { CLUSTER_BAND, CLUSTER_BOX_MARGIN, cardSize, cardsExtent } from './place-tables';
import { CAPTION_PAD, LINE_SPACING, MIN_LINE_RADII } from '../../clusters/spheres/project-captions';
import { placeGraph } from './place-projects';
import type { Disc } from './untangle';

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

/** These lay out dozens of tables: well over the default limit on a loaded machine. */
const SLOW = { timeout: 30_000 };

describe('blockAround', () => {
  const hub = card('hub', 'hub', 'hub', 20, 8);
  const satellites = (count: number) => Array.from({ length: count }, (_, index) => card(`s${index}`, 'satellite', 'hub', 4 + (index % 13), 3 + (index % 5)));
  const overlapping = (places: Map<string, { x: number; y: number }>, nodes: CodeNode[]): boolean =>
    nodes.some((a) => nodes.some((c) => {
      if (c.id <= a.id) return false;
      const [p, q] = [places.get(a.id)!, places.get(c.id)!];
      const [sa, sc] = [cardSize(a, 1), cardSize(c, 1)];
      return Math.abs(p.x - q.x) < (sa.width + sc.width) / 2 && Math.abs(p.y - q.y) < (sa.height + sc.height) / 2;
    }));

  it('sets three cards in an L: one beside the hub, one above or below it', () => {
    const [one, two] = satellites(2);
    const places = blockAround(hub, [one, two], 1, 1);
    const at = (id: string) => places.get(id)!;
    const sides = [one, two].map((node) => ({ along: Math.abs(at(node.id).y - at('hub').y) < 1e-9, up: Math.abs(at(node.id).x - at('hub').x) < 1e-9 }));
    // exactly one is on the row of the hub, and exactly one on its column
    expect(sides.filter(({ along }) => along)).toHaveLength(1);
    expect(sides.filter(({ up }) => up)).toHaveLength(1);
  });

  it('keeps every card clear of the others, in a block about as high as it is wide', () => {
    for (const count of [1, 2, 3, 4, 5, 8, 12, 20, 30]) {
      const nodes = satellites(count);
      const places = blockAround(hub, nodes, 1, 1);
      expect(places.size).toBe(count + 1);
      expect(overlapping(places, [hub, ...nodes])).toBe(false);
      const boxes = [hub, ...nodes].map((node) => ({ at: places.get(node.id)!, size: cardSize(node, 1) }));
      const [left, right] = [Math.min(...boxes.map(({ at, size }) => at.x - size.width / 2)), Math.max(...boxes.map(({ at, size }) => at.x + size.width / 2))];
      const [bottom, top] = [Math.min(...boxes.map(({ at, size }) => at.y - size.height / 2)), Math.max(...boxes.map(({ at, size }) => at.y + size.height / 2))];
      const shape = (right - left) / (top - bottom);
      // wide cards make wide blocks, but never a line of cards: the block is about as high as it is wide
      if (count >= 2) {
        expect(shape).toBeGreaterThan(1 / 2.6);
        expect(shape).toBeLessThan(2.6);
      }
    }
  });

  it('puts the hub on the middle cell of a block that has one', () => {
    // equal, square cards make a 3 by 3 block of nine, which has a cell at its middle
    const square = (id: string, vault: string) => card(id, vault, 'hub', 8, 8);
    const around = Array.from({ length: 8 }, (_, index) => square(`s${index}`, 'satellite'));
    const places = blockAround(square('hub', 'hub'), around, 1, 1);
    expect(places.get('hub')).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('works without a hub', () => {
    const places = blockAround(undefined, satellites(4), 1, 1);
    expect(places.size).toBe(4);
    expect(new Set([...places.values()].map((place) => place.x)).size).toBe(2);
    expect(new Set([...places.values()].map((place) => place.y)).size).toBe(2);
  });
});

describe('placeVault', SLOW, () => {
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
    }, 30_000); // the biggest model is slow when the whole suite runs at once
  }

  it('moves a third cluster aside when a link between two others would cross its frame', () => {
    const nodes = ['a', 'b', 'c'].flatMap((id) => [card(`hub_${id}`, 'hub', `hub_${id}`, 8, 4), card(`sat_${id}`, 'satellite', `hub_${id}`, 6, 4)]);
    const layered: CodeGraph = {
      schema: 'code-graph/3',
      meta: { name: 'dv', domain: 'database' },
      nodes,
      edges: [reference('sat_a', 'hub_a'), reference('sat_b', 'hub_b'), reference('sat_c', 'hub_c'), reference('hub_a', 'hub_b')],
    };
    const { positions } = placeVault(layered, options);
    const boxExtent = cardsExtent(nodes.filter((node) => node.attrs?.['cluster'] === 'hub_c'), positions, options.unit);
    const box = {
      x: (boxExtent.min.x + boxExtent.max.x) / 2,
      y: (boxExtent.min.y + boxExtent.max.y) / 2,
      halfWidth: (boxExtent.max.x - boxExtent.min.x) / 2 + CLUSTER_BOX_MARGIN * options.unit,
      halfHeight: (boxExtent.max.y - boxExtent.min.y) / 2 + CLUSTER_BOX_MARGIN * options.unit,
    };
    const from = positions.get('hub_a')!;
    const to = positions.get('hub_b')!;
    expect(crossesBox(from.x, from.y, to.x, to.y, box, 0)).toBe(false);
  });

  it('spaces the cards of a cluster as much vertically as horizontally', () => {
    const wide = (id: string, vault: string): CodeNode => card(id, vault, 'hub_a', 10, 4);
    const cluster: CodeGraph = {
      schema: 'code-graph/3',
      meta: { name: 'dv', domain: 'database' },
      nodes: [wide('hub_a', 'hub'), wide('sat_a', 'satellite'), wide('sat_b', 'satellite'), wide('sat_c', 'satellite')],
      edges: [],
    };
    const { positions } = placeVault(cluster, options);
    const nodes = cluster.nodes;
    const gaps = { x: [] as number[], y: [] as number[] };
    for (let i = 0; i < nodes.length; i++)
      for (let j = i + 1; j < nodes.length; j++) {
        const [a, b] = [positions.get(nodes[i].id)!, positions.get(nodes[j].id)!];
        if (Math.abs(a.x - b.x) < 1e-6) gaps.y.push(Math.abs(a.y - b.y) - 4);
        if (Math.abs(a.y - b.y) < 1e-6) gaps.x.push(Math.abs(a.x - b.x) - 10);
      }
    expect(gaps.x.length).toBeGreaterThan(0);
    expect(gaps.y.length).toBeGreaterThan(0);
    expect(Math.max(...gaps.x)).toBeCloseTo(Math.max(...gaps.y), 6);
  });

  it('keeps a real gap between a hub and each of its satellites, so their link is not a micro-stroke', () => {
    const graph = vaultOf(5);
    const { positions } = placeVault(graph, options);
    const byId = new Map(graph.nodes.map((node) => [node.id, node] as const));
    for (const node of graph.nodes) {
      if (node.attrs?.['vault'] !== 'satellite') continue;
      const anchor = graph.nodes.find((candidate) => candidate.attrs?.['cluster'] === node.attrs?.['cluster'] && candidate.attrs?.['vault'] === 'hub');
      if (!anchor) continue;
      const [a, b] = [positions.get(node.id)!, positions.get(anchor.id)!];
      const [sa, sb] = [cardSize(node, options.unit), cardSize(anchor, options.unit)];
      const gapX = Math.max(0, Math.abs(a.x - b.x) - (sa.width + sb.width) / 2);
      const gapY = Math.max(0, Math.abs(a.y - b.y) - (sa.height + sb.height) / 2);
      expect(Math.hypot(gapX, gapY)).toBeGreaterThanOrEqual(2 * options.unit);
    }
    expect(byId.size).toBe(graph.nodes.length);
  });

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

describe('the order vault layers are built in', () => {
  it('starts with the heart of the vault and ends with the annex, unlike the order they are drawn in', () => {
    expect(VAULT_BUILD_ORDER[0]).toBe('Raw Vault');
    expect(VAULT_BUILD_ORDER[VAULT_BUILD_ORDER.length - 1]).toBe('Other');
    expect(vaultBuildRank('Raw Vault')).toBeLessThan(vaultBuildRank('Staging'));
    expect(vaultBuildRank('Staging')).toBeLessThan(vaultBuildRank('Business Vault'));
    expect(vaultBuildRank('Business Vault')).toBeLessThan(vaultBuildRank('Information Mart'));
    // the boxes are still drawn in the order the data flows
    expect(layerRank('Staging')).toBeLessThan(layerRank('Raw Vault'));
  });
});

describe('placeGraph, a Data Vault in layers', SLOW, () => {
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

  it('spreads the tables of a layer that has no references between them over its box', () => {
    const many: CodeGraph = {
      ...graph,
      nodes: [
        ...graph.nodes,
        ...Array.from({ length: 6 }, (_, index) => inLayer(card(`stg_${index}`, 'other'), 'Staging')),
      ],
    };
    const placement = placeGraph(many, { ...options, vault: true, systems: 'cluster', depth: 1, minSize: 2, layerOf: {} } as never);
    const staging = placement.blocks.find((block) => block.id === 'Staging')!;
    const tables = many.nodes.filter((node) => node.attrs?.['vaultLayer'] === 'Staging');
    const xs = new Set(tables.map((node) => Math.round(placement.positionOf(node.id)!.x - staging.center.x)));
    const ys = new Set(tables.map((node) => Math.round(placement.positionOf(node.id)!.y - staging.center.y)));
    expect(xs.size).toBe(1);
    expect(ys.size).toBeGreaterThan(1);
  });

  it('sets the tables of a layer around the vault in the order of the tables they reference', () => {
    const column = (id: string, parent: string): CodeNode => ({ id, kind: 'column', name: id, parent });
    const paired: CodeGraph = {
      schema: 'code-graph/3',
      meta: { name: 'dv', domain: 'database' },
      nodes: [
        inLayer(card('hub_a', 'hub', 'hub_a'), 'Raw Vault'),
        inLayer(card('hub_b', 'hub', 'hub_b'), 'Raw Vault'),
        inLayer(card('link_ab', 'link', 'link_ab'), 'Raw Vault'),
        inLayer(card('stg_a', 'other'), 'Staging'),
        inLayer(card('stg_b', 'other'), 'Staging'),
        column('hub_a/k', 'hub_a'),
        column('hub_b/k', 'hub_b'),
        column('link_ab/a', 'link_ab'),
        column('link_ab/b', 'link_ab'),
        column('stg_a/k', 'stg_a'),
        column('stg_b/k', 'stg_b'),
      ],
      edges: [
        reference('link_ab/a', 'hub_a/k'),
        reference('link_ab/b', 'hub_b/k'),
        reference('stg_a/k', 'hub_a/k'),
        reference('stg_b/k', 'hub_b/k'),
      ],
    };
    const placement = placeGraph(paired, { ...options, vault: true, systems: 'cluster', depth: 1, minSize: 2, layerOf: {} } as never);
    const y = (id: string) => placement.positionOf(id)!.y;
    // whichever way the two hubs stand in the vault, their staging tables stand in the same order
    expect(Math.sign(y('hub_a') - y('hub_b'))).toBe(Math.sign(y('stg_a') - y('stg_b')));
  });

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

  it('leaves the colour of the layer boxes to the drawing: a kept placement must not hold an old palette', () => {
    const placement = placeGraph(graph, { ...options, vault: true, systems: 'cluster', depth: 1, minSize: 2, layerOf: {} } as never);
    for (const block of placement.blocks) expect(block.color).toBeUndefined();
  });

  it('gives every layer box a title band of the same fixed height, even a layer with a long name', () => {
    const named: CodeGraph = {
      ...graph,
      nodes: [inLayer(card('long', 'other'), 'A very long layer name'), ...graph.nodes],
    };
    const placement = placeGraph(named, { ...options, vault: true, systems: 'cluster', depth: 1, minSize: 2, layerOf: {} } as never);
    const bands = new Set(placement.blocks.map((block) => block.caption.band));
    expect(bands.size).toBe(1);
    expect([...bands][0]).toBeCloseTo((LINE_SPACING + CAPTION_PAD) * MIN_LINE_RADII * options.unit, 6);
    for (const block of placement.blocks) expect(block.caption.lines).toHaveLength(1);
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

  it('narrows the annex to the layers it is linked to, its tables in rows as wide as them', () => {
    const column = (id: string, parent: string): CodeNode => ({ id, kind: 'column', name: id, parent });
    const maps = ['map_a', 'map_b', 'map_c', 'map_d', 'map_e'];
    const many: CodeGraph = {
      schema: 'code-graph/3',
      meta: { name: 'dv', domain: 'database' },
      nodes: [
        ...graph.nodes,
        ...maps.map((id) => inLayer(card(id, 'other'), 'Other')),
        ...maps.map((id) => column(`${id}/k`, id)),
        column('hub_customer/k', 'hub_customer'),
      ],
      edges: [...graph.edges, ...maps.map((id) => reference(`${id}/k`, 'hub_customer/k'))],
    };
    const placement = placeGraph(many, { ...options, vault: true, systems: 'cluster', depth: 1, minSize: 2, layerOf: {} } as never);
    const annex = placement.blocks.find((block) => block.id === 'Other')!;
    const raw = placement.blocks.find((block) => block.id === 'Raw Vault')!;
    // all its tables lead to the raw vault: the annex is exactly as wide as that layer, and right under it
    expect(annex.center.x - annex.width / 2).toBeCloseTo(raw.center.x - raw.width / 2);
    expect(annex.center.x + annex.width / 2).toBeCloseTo(raw.center.x + raw.width / 2);
    expect(annex.center.y + annex.height / 2).toBeLessThan(raw.center.y - raw.height / 2);
    for (const id of maps) {
      const at = placement.positionOf(id)!;
      expect(Math.abs(at.x - annex.center.x)).toBeLessThan(annex.width / 2);
      expect(Math.abs(at.y - annex.center.y)).toBeLessThan(annex.height / 2);
    }
  });

  describe('the schemas outside the vault', () => {
    const column = (id: string, parent: string): CodeNode => ({ id, kind: 'column', name: id, parent });
    /** A table of the annex in `schema`, with a key leading to `to` (a table of the flow), or to nothing. */
    const mapping = (schema: string, name: string, to?: string): { nodes: CodeNode[]; edges: CodeEdge[] } => {
      const id = `${schema}::${name}`;
      return {
        nodes: [inLayer(card(id, 'other'), 'Other'), column(`${id}/k`, id)],
        edges: to ? [reference(`${id}/k`, `${to}/k`)] : [],
      };
    };
    const vaultWith = (...mappings: { nodes: CodeNode[]; edges: CodeEdge[] }[]): CodeGraph => ({
      ...graph,
      nodes: [...graph.nodes, ...['stg_customer', 'hub_customer', 'dim_customer'].map((id) => column(`${id}/k`, id)), ...mappings.flatMap((m) => m.nodes)],
      edges: [...graph.edges, ...mappings.flatMap((m) => m.edges)],
    });
    const place = (vault: CodeGraph) => placeGraph(vault, { ...options, vault: true, systems: 'cluster', depth: 1, minSize: 2, layerOf: {} } as never);
    const edges = (block: { center: { x: number; y: number }; width: number; height: number }) => ({
      left: block.center.x - block.width / 2,
      right: block.center.x + block.width / 2,
      top: block.center.y + block.height / 2,
      bottom: block.center.y - block.height / 2,
    });

    it('gives each schema a box of its own, titled with the schema, in the colour of the annex', () => {
      const placement = place(vaultWith(mapping('crm', 'map_a', 'stg_customer'), mapping('erp', 'map_b', 'dim_customer')));
      const crm = placement.blocks.find((block) => block.id === 'Other/crm')!;
      const erp = placement.blocks.find((block) => block.id === 'Other/erp')!;
      expect(crm.label).toBe('crm');
      expect(erp.label).toBe('erp');
      expect(placement.blockOf('crm::map_a')).toBe('Other/crm');
      expect(placement.blocks.some((block) => block.id === 'Other')).toBe(false);
    });

    it('spans exactly the layers a schema is linked to, and shares a band with the schemas it does not overlap', () => {
      const placement = place(
        vaultWith(mapping('crm', 'map_a', 'stg_customer'), mapping('erp', 'map_b', 'dim_customer'), mapping('ops', 'map_c', 'stg_customer'), mapping('ops', 'map_d', 'hub_customer')),
      );
      const box = (id: string) => edges(placement.blocks.find((block) => block.id === id)!);
      const [staging, raw, mart] = [box('Staging'), box('Raw Vault'), box('Information Mart')];
      const [crm, erp, ops] = [box('Other/crm'), box('Other/erp'), box('Other/ops')];
      expect(crm.left).toBeCloseTo(staging.left);
      expect(crm.right).toBeCloseTo(staging.right);
      expect(erp.left).toBeCloseTo(mart.left);
      expect(erp.right).toBeCloseTo(mart.right);
      expect(ops.left).toBeCloseTo(staging.left);
      expect(ops.right).toBeCloseTo(raw.right);
      // crm and erp lie under one layer each, apart: they share the band nearest the layers; ops lies under two and
      // overlaps crm: it stands in the band under them
      expect(crm.top).toBeCloseTo(erp.top);
      expect(ops.top).toBeLessThan(Math.min(crm.bottom, erp.bottom));
      for (const annex of [crm, erp, ops]) expect(annex.top).toBeLessThan(Math.min(staging.bottom, raw.bottom, mart.bottom));
    });

    it('spans the whole row for a schema linked to no layer', () => {
      const placement = place(vaultWith(mapping('crm', 'map_a', 'stg_customer'), mapping('audit', 'log')));
      const flow = placement.blocks.filter((block) => !block.id.startsWith('Other')).map(edges);
      const audit = edges(placement.blocks.find((block) => block.id === 'Other/audit')!);
      expect(audit.left).toBeCloseTo(Math.min(...flow.map((box) => box.left)));
      expect(audit.right).toBeCloseTo(Math.max(...flow.map((box) => box.right)));
    });
  });

  it('keeps every table inside the box of its layer, including the annex', () => {
    const column = (id: string, parent: string): CodeNode => ({ id, kind: 'column', name: id, parent });
    const maps = ['map_a', 'map_b', 'map_c', 'map_d'];
    const layered: CodeGraph = {
      schema: 'code-graph/3',
      meta: { name: 'dv', domain: 'database' },
      nodes: [
        ...graph.nodes,
        ...maps.map((id) => inLayer(card(id, 'other'), 'Other')),
        ...maps.map((id) => inLayer(card(`stg_${id}`, 'other'), 'Staging')),
        ...maps.map((id) => column(`${id}/k`, id)),
        ...maps.map((id) => column(`stg_${id}/k`, `stg_${id}`)),
        column('hub_customer/k', 'hub_customer'),
      ],
      edges: [...graph.edges, ...maps.map((id) => reference(`${id}/k`, 'hub_customer/k')), ...maps.map((id) => reference(`stg_${id}/k`, 'hub_customer/k'))],
    };
    const placement = placeGraph(layered, { ...options, vault: true, systems: 'cluster', depth: 1, minSize: 2, layerOf: {} } as never);
    for (const node of layered.nodes) {
      const at = placement.positionOf(node.id);
      const block = placement.blocks.find((b) => b.id === placement.blockOf(node.id));
      if (!at || !block) continue;
      expect(Math.abs(at.x - block.center.x)).toBeLessThanOrEqual(block.width / 2);
      expect(Math.abs(at.y - block.center.y)).toBeLessThanOrEqual(block.height / 2);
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
    // bringing the layers against one another may use some of the room they have spare, once, and no more afterwards.
    // A layer caption now follows its own content, so a reseed that spreads the tables a little can also widen the
    // boxes; the point of this check is that it settles and then stays put, not that nothing changes at all.
    const settled = width(placement.positions);
    expect(settled).toBeLessThanOrEqual(first * 1.12);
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

  it('puts no box around the groups, and keeps the rectangles of the groups apart, each table left of those it refers to', () => {
    const placement = placeGraph(graph, { ...options, tables: true, systems: 'cluster', depth: 1, minSize: 2, layerOf: {} } as never);
    expect(placement.blocks).toEqual([]);
    // the groups are drawn as the rectangles round their cards: those keep apart, however close the groups are drawn
    const [sales, stock] = ['sales', 'stock'].map((group) => cardsExtent(graph.nodes.filter((node) => node.attrs?.['cluster'] === group), placement.positions, 1));
    const apart = Math.max(stock.min.x - sales.max.x, sales.min.x - stock.max.x, stock.min.y - sales.max.y, sales.min.y - stock.max.y);
    expect(apart).toBeGreaterThan(0);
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

describe('spreadAlone', () => {
  const disc = (id: string, radius = 2): Disc => ({ id, radius, x: 0, y: 0, offsets: new Map([[id, { x: 0, y: 0, z: 0 }]]) });

  it('stacks unlinked circles in one vertical line, a whole cell apart', () => {
    const discs = Array.from({ length: 9 }, (_, at) => disc(`d${at}`));
    spreadAlone(discs, 1);
    // one column: each circle is as high as it is wide (4) plus the room between clusters (1)
    expect(new Set(discs.map((item) => item.x))).toEqual(new Set([0]));
    expect(new Set(discs.map((item) => Math.round(item.y)))).toEqual(new Set([-20, -15, -10, -5, 0, 5, 10, 15, 20]));
    for (let i = 0; i < discs.length; i++)
      for (let j = i + 1; j < discs.length; j++)
        expect(Math.abs(discs[i].y - discs[j].y)).toBeGreaterThanOrEqual(4 + 1 - 1e-6);
  });

  it('gives the circle its own height in the stack', () => {
    const discs = [disc('a', 2), disc('b', 5), disc('c', 2), disc('d', 2)];
    spreadAlone(discs, 1);
    expect(new Set(discs.map((item) => item.x))).toEqual(new Set([0]));
    const gaps = discs.slice(1).map((item, at) => item.y - discs[at].y);
    expect(gaps[0]).toBeCloseTo((4 + 10) / 2 + 1, 6);
    expect(gaps[1]).toBeCloseTo((10 + 4) / 2 + 1, 6);
  });
});

describe('the rectangles round the clusters', SLOW, () => {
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
        // the boxes are packed to touch exactly: allow for the rounding of the shift from circles to rectangles
        const room = 1e-6;
        expect(a.maxX < b.minX + room || b.maxX < a.minX + room || a.maxY < b.minY + room || b.maxY < a.minY + room, `${a.key} / ${b.key}`).toBe(true);
      }
    const extent = vaultExtent(graph.nodes, positions, 1, 'cluster');
    for (const frame of all) expect(frame.maxY).toBeLessThanOrEqual(extent.max.y + 1e-6);
  });
});

import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { placeGraph, placeWithoutTests } from './place-projects';
import { CLUSTER_BOX_MARGIN, cardSize, cardsExtent, compactClusterBoxes, orderInGrid, packZones, placeClusterGrid, placeTables, separateClusterBoxes } from './place-tables';
import { graphOf as codeGraph } from '../../../../testing/fixtures';

const card = (id: string, cluster: string): CodeNode => ({ id, kind: 'table', name: id, attrs: { cluster, cardWidth: 8, cardHeight: 4 } });
const reference = (source: string, target: string): CodeEdge => ({ source, target, kind: 'references' });
const graphOf = (nodes: CodeNode[], edges: CodeEdge[] = []) => codeGraph(nodes, edges, { name: 'db', domain: 'database' });

const shop = graphOf(
  [card('orders', 'sales'), card('customer', 'sales'), card('line', 'sales'), card('setting', 'sales'), card('stock', 'goods'), card('product', 'goods')],
  [reference('orders', 'customer'), reference('line', 'orders'), reference('stock', 'product'), reference('line', 'product')],
);
const options = { systems: 'auto' as const, depth: 1, unit: 1, gap: 1, minSize: 2, layerOf: {}, groupAttribute: 'cluster', tables: true };

describe('placeTables', () => {
  const { positions } = placeTables(shop, { unit: 1 });
  const x = (id: string) => positions.get(id)!.x;
  const y = (id: string) => positions.get(id)!.y;

  it('sets a table left of the tables it refers to, in a plane: a reference leaves its card by the side', () => {
    expect(x('line')).toBeLessThan(x('orders'));
    expect(x('orders')).toBeLessThan(x('customer'));
    expect([...positions.values()].every((at) => at.z === 0)).toBe(true);
  });

  it('keeps the cards clear of one another', () => {
    const ids = [...positions.keys()];
    for (const a of ids)
      for (const b of ids.filter((other) => other > a)) {
        const [p, q] = [positions.get(a)!, positions.get(b)!];
        expect(Math.abs(p.x - q.x) >= 8 || Math.abs(p.y - q.y) >= 4).toBe(true);
      }
  });

  it('puts a table bound to none under the others', () => {
    expect(y('setting')).toBeLessThan(Math.min(y('customer'), y('product')));
  });
});

describe('the tables of several groups', () => {
  it('stand in a circle per group, in no box, the circles apart', () => {
    const placement = placeWithoutTests(shop, options);

    expect(placement.blocks).toEqual([]);
    const [sales, goods] = ['sales', 'goods'].map((group) => {
      const { min, max } = cardsExtent(shop.nodes.filter((node) => node.attrs?.['cluster'] === group), placement.positions, 1);
      return { min, max };
    });
    // the boxes of the cards of two groups do not overlap
    expect(sales.max.x <= goods.min.x || goods.max.x <= sales.min.x || sales.max.y <= goods.min.y || goods.max.y <= sales.min.y).toBe(true);
  });
});

describe('placeClusterGrid', () => {
  const nodes = [
    ...Array.from({ length: 24 }, (_, i) => card(`a${i}`, 'a')),
    ...Array.from({ length: 9 }, (_, i) => card(`b${i}`, 'b')),
  ];
  const graph: CodeGraph = { schema: 'code-graph/3', meta: { name: 't' }, nodes, edges: [] };
  const placement = placeClusterGrid(graph, { unit: 1, spacing: 1, gap: 3, groupAttribute: 'cluster' });
  const box = (cluster: string) => cardsExtent(nodes.filter((node) => node.attrs?.['cluster'] === cluster), placement.positions, 1);

  it('puts the cards of each cluster in a regular grid', () => {
    const a = box('a');
    const width = a.max.x - a.min.x;
    const height = a.max.y - a.min.y;
    expect(width).toBeGreaterThan(30);
    expect(Math.max(width / height, height / width)).toBeLessThanOrEqual(2);
  });

  it('packs the cluster rectangles side by side without overlap', () => {
    const a = box('a');
    const b = box('b');
    expect(a.max.x <= b.min.x || b.max.x <= a.min.x || a.max.y <= b.min.y || b.max.y <= a.min.y).toBe(true);
  });
});

describe('the tables of a data model in several projects', () => {
  const projectCard = (id: string, cluster: string, project: string): CodeNode => ({ id, kind: 'table', name: id, loc: { file: `${project}.ts`, line: 1, endLine: 1 }, attrs: { cluster, project, cardWidth: 8, cardHeight: 4 } });
  const tall = Array.from({ length: 40 }, (_, i) => projectCard(`t${i}`, 'tall', 'api'));
  const code = graphOf(
    [
      ...tall,
      projectCard('orders', 'sales', 'api'),
      projectCard('customer', 'sales', 'api'),
      projectCard('stock', 'goods', 'api'),
      projectCard('product', 'goods', 'api'),
      projectCard('view', 'sales', 'web'),
      projectCard('model', 'goods', 'web'),
    ],
    [
      ...tall.slice(1).map((node, i) => reference(node.id, tall[i].id)),
      reference('orders', 'customer'),
      reference('stock', 'product'),
      reference('view', 'model'),
    ],
  );

  it('keeps a block per project, and every pair of cluster regions of a block apart', () => {
    const placement = placeWithoutTests(code, { ...options, clustersApart: true, languageSilos: true, projects: [['api', []], ['web', []]] });
    const region = (project: string, cluster: string) =>
      cardsExtent(code.nodes.filter((node) => node.attrs?.['project'] === project && node.attrs?.['cluster'] === cluster), placement.positions, 1);
    const clusters = ['tall', 'sales', 'goods'];
    for (let i = 0; i < clusters.length; i++)
      for (let j = i + 1; j < clusters.length; j++) {
        const a = region('api', clusters[i]);
        const b = region('api', clusters[j]);
        expect(a.max.x <= b.min.x || b.max.x <= a.min.x || a.max.y <= b.min.y || b.max.y <= a.min.y, `${clusters[i]} / ${clusters[j]}`).toBe(true);
      }
    expect(placement.blocks.map((block) => block.id).sort()).toEqual(['api', 'web']);
    // the clusters of a project stay inside its block
    for (const block of placement.blocks)
      for (const node of code.nodes.filter((candidate) => candidate.attrs?.['project'] === block.id)) {
        const at = placement.positions.get(node.id)!;
        expect(Math.abs(at.x - block.center.x)).toBeLessThanOrEqual(block.width / 2);
        expect(Math.abs(at.y - block.center.y)).toBeLessThanOrEqual(block.height / 2);
      }
  });
});

describe('packZones', () => {
  const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a, gap: number): boolean =>
    a.x < b.x + b.width + gap - 1e-6 && b.x < a.x + a.width + gap - 1e-6 && a.y < b.y + b.height + gap - 1e-6 && b.y < a.y + a.height + gap - 1e-6;

  it('keeps every rectangle clear of the others, and packs them tighter than a grid of equal cells', () => {
    const rects = [
      { id: 'big', width: 100, height: 60 },
      { id: 'tall', width: 20, height: 80 },
      { id: 'flat', width: 70, height: 10 },
      { id: 'small', width: 15, height: 15 },
      { id: 'small2', width: 15, height: 12 },
    ];
    const zones = packZones(rects, 4);
    const all = [...zones.values()];
    expect(all).toHaveLength(rects.length);
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(overlap(all[i], all[j], 4)).toBe(false);
    for (const rect of rects) expect(zones.get(rect.id)).toMatchObject({ width: rect.width, height: rect.height });
    const [width, height] = [Math.max(...all.map((zone) => zone.x + zone.width)), Math.max(...all.map((zone) => zone.y + zone.height))];
    // a grid of 3 columns and 2 rows of the biggest cells would take 3 * 104 by 2 * 84
    expect(width * height).toBeLessThan(3 * 104 * 2 * 84);
  });
});

describe('the cards of a cluster, like the parts of a circuit', () => {
  const part = (id: string): CodeNode => ({ id, kind: 'table', name: id, attrs: { cluster: 'c', cardWidth: 10, cardHeight: 6 } });

  it('puts the cards that are linked next to one another', () => {
    // two chains a-b-c-d and e-f, given in an order that scatters them
    const nodes = ['a', 'e', 'c', 'f', 'b', 'd'].map(part);
    const weights = new Map<string, Map<string, number>>();
    const link = (x: string, y: string) => {
      weights.set(x, (weights.get(x) ?? new Map()).set(y, 1));
      weights.set(y, (weights.get(y) ?? new Map()).set(x, 1));
    };
    link('a', 'b');
    link('b', 'c');
    link('c', 'd');
    link('e', 'f');
    const order = orderInGrid(nodes, weights, 3).map((node) => node.id);
    const at = (id: string) => ({ column: order.indexOf(id) % 3, row: Math.floor(order.indexOf(id) / 3) });
    const apart = (x: string, y: string) => Math.abs(at(x).column - at(y).column) + Math.abs(at(x).row - at(y).row);
    for (const [x, y] of [['a', 'b'], ['b', 'c'], ['c', 'd'], ['e', 'f']]) expect(apart(x, y), `${x}-${y}`).toBe(1);
  });

  it('leaves wider channels between the cards of a busy cluster than of a quiet one', () => {
    const star = (hub: string, leaves: number): CodeGraph =>
      graphOf([part(hub), ...Array.from({ length: leaves }, (_, i) => part(`${hub}${i}`))], Array.from({ length: leaves }, (_, i) => ({ source: hub, target: `${hub}${i}`, kind: 'type_of' as const })));
    // the least room between two cards of the cluster, border to border, along the way they stand apart
    const spread = (graph: CodeGraph): number => {
      const { positions } = placeClusterGrid(graph, { unit: 1, spacing: 1, gap: 1, groupAttribute: 'cluster' });
      const cards = graph.nodes.map((node) => ({ at: positions.get(node.id)!, ...cardSize(node, 1) }));
      let least = Infinity;
      for (const a of cards)
        for (const b of cards)
          if (a !== b) least = Math.min(least, Math.max(Math.abs(a.at.x - b.at.x) - (a.width + b.width) / 2, Math.abs(a.at.y - b.at.y) - (a.height + b.height) / 2));
      return least;
    };
    const [quiet, busy] = [spread(star('q', 3)), spread(star('b', 8))];
    expect(quiet).toBeGreaterThanOrEqual(4 - 1e-6);
    expect(busy).toBeGreaterThan(quiet);
  });
});

describe('separateClusterBoxes', () => {
  it('leaves a least room between a cluster box and a loose card even when no gap is asked for', () => {
    const sized = (id: string, cluster: string | undefined, width: number, height: number): CodeNode => ({
      id,
      kind: 'table',
      name: id,
      attrs: { ...(cluster ? { cluster } : {}), cardWidth: width, cardHeight: height },
    });
    const nodes = [sized('a1', 'a', 10, 6), sized('a2', 'a', 10, 6), sized('loose', undefined, 6, 4)];
    const positions = new Map(nodes.map((node) => [node.id, { x: 0, y: 0, z: 0 }] as const));
    const result = separateClusterBoxes(nodes, positions, 1, 'cluster', 0);
    const [a, loose] = [result.get('a1')!, result.get('loose')!];
    // the cluster is 10 wide and 6 high, the loose card 6 by 4: at least one axis keeps a whole node radius clear
    expect(Math.abs(a.x - loose.x) >= 10 - 1e-6 || Math.abs(a.y - loose.y) >= 6 - 1e-6).toBe(true);
  });
});

describe('the clusters of a data model, each drawn alone then set against the others', () => {
  const sized = (id: string, cluster: string, width: number, height: number): CodeNode => ({ id, kind: 'table', name: id, attrs: { cluster, cardWidth: width, cardHeight: height } });
  const clusters = ['a', 'b', 'c', 'd', 'e'];
  const nodes = clusters.flatMap((cluster, index) => Array.from({ length: 3 + index * 2 }, (_, i) => sized(`${cluster}${i}`, cluster, 6 + ((i * 5) % 9), 4 + ((i * 3) % 7))));
  const graph = graphOf(nodes, nodes.slice(1).map((node, i) => ({ source: node.id, target: nodes[i].id, kind: 'type_of' as const })));
  const placement = placeClusterGrid(graph, { unit: 1, spacing: 1, gap: 1, groupAttribute: 'cluster' });
  /** The rectangle drawn round a cluster: its cards and the margin round them. */
  const box = (cluster: string) => {
    const { min, max } = cardsExtent(nodes.filter((node) => node.attrs?.['cluster'] === cluster), placement.positions, 1);
    return { minX: min.x - CLUSTER_BOX_MARGIN, maxX: max.x + CLUSTER_BOX_MARGIN, minY: min.y - CLUSTER_BOX_MARGIN, maxY: max.y + CLUSTER_BOX_MARGIN };
  };

  it('keeps the rectangles drawn round the clusters clear of one another, margin included', () => {
    for (let i = 0; i < clusters.length; i++)
      for (let j = i + 1; j < clusters.length; j++) {
        const [a, b] = [box(clusters[i]), box(clusters[j])];
        expect(a.maxX < b.minX || b.maxX < a.minX || a.maxY < b.minY || b.maxY < a.minY, `${clusters[i]} / ${clusters[j]}`).toBe(true);
      }
  });

  it('draws no cluster as a long strip: its cards stand together, in the shape their links give them', () => {
    for (const cluster of clusters) {
      const { min, max } = cardsExtent(nodes.filter((node) => node.attrs?.['cluster'] === cluster), placement.positions, 1);
      const [width, height] = [max.x - min.x, max.y - min.y];
      // (a chain of cards, the biggest here, keeps something of its length)
      expect(Math.max(width / height, height / width), cluster).toBeLessThan(4);
    }
  });
});

describe('a big cluster among many small ones', () => {
  it('never has its rectangle over another, whatever the sizes and the links', () => {
    let seed = 7;
    const random = (): number => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const nodes: CodeNode[] = [];
    const sizes = [60, 25, 14, 9, ...Array.from({ length: 26 }, () => 2 + Math.floor(random() * 6))];
    sizes.forEach((count, cluster) => {
      for (let i = 0; i < count; i++) nodes.push({ id: `c${cluster}n${i}`, kind: 'table', name: `n${i}`, attrs: { cluster: `c${cluster}`, cardWidth: 6 + Math.floor(random() * 14), cardHeight: 3 + Math.floor(random() * 12) } });
    });
    const edges = nodes.slice(1).filter(() => random() < 0.7).map((node, i) => ({ source: node.id, target: nodes[Math.floor(random() * (i + 1))].id, kind: 'type_of' as const }));
    const { positions } = placeClusterGrid(graphOf(nodes, edges), { unit: 1, spacing: 1, gap: 1, groupAttribute: 'cluster' });
    const boxes = sizes.map((_, cluster) => {
      const { min, max } = cardsExtent(nodes.filter((node) => node.attrs?.['cluster'] === `c${cluster}`), positions, 1);
      return { cluster, minX: min.x - CLUSTER_BOX_MARGIN, maxX: max.x + CLUSTER_BOX_MARGIN, minY: min.y - CLUSTER_BOX_MARGIN, maxY: max.y + CLUSTER_BOX_MARGIN };
    });
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i], boxes[j]];
        expect(a.maxX < b.minX || b.maxX < a.minX || a.maxY < b.minY || b.maxY < a.minY, `c${a.cluster} / c${b.cluster}`).toBe(true);
      }
  });
});

describe('the cards of tests in a data model', () => {
  it('stay in the rectangle of their cluster, laid out like any other card', () => {
    const card = (id: string, cluster: string, test = false): CodeNode => ({ id, kind: 'table', name: id, attrs: { cluster, cardWidth: 8, cardHeight: 4, ...(test ? { test: true } : {}) } });
    const nodes = [
      ...Array.from({ length: 30 }, (_, i) => card(`big${i}`, 'big', i % 10 === 0)),
      ...Array.from({ length: 4 }, (_, i) => card(`small${i}`, 'small')),
    ];
    const { positions } = placeGraph(graphOf(nodes, []), { ...options, clustersApart: true });
    const region = (cluster: string) => cardsExtent(nodes.filter((node) => node.attrs?.['cluster'] === cluster), positions, 1);
    const [a, b] = [region('big'), region('small')];
    expect(a.max.x <= b.min.x || b.max.x <= a.min.x || a.max.y <= b.min.y || b.max.y <= a.min.y).toBe(true);
    expect(nodes.every((node) => positions.has(node.id))).toBe(true);
  });
});

describe('compactClusterBoxes', () => {
  const card = (id: string, cluster?: string): CodeNode => ({ id, kind: 'table', name: id, attrs: { cardWidth: 10, cardHeight: 6, ...(cluster ? { cluster } : {}) } });
  const rectOf = (nodes: CodeNode[], positions: ReadonlyMap<string, { x: number; y: number; z: number }>) => cardsExtent(nodes, positions, 1);
  const gapBetween = (a: ReturnType<typeof rectOf>, b: ReturnType<typeof rectOf>) => Math.max(b.min.x - a.max.x, a.min.x - b.max.x, b.min.y - a.max.y, a.min.y - b.max.y);

  it('draws far apart groups together, keeping the room between their rectangles', () => {
    const nodes = [card('a1', 'a'), card('a2', 'a'), card('b1', 'b'), card('lone')];
    const positions = new Map([
      ['a1', { x: -100, y: 0, z: 0 }], ['a2', { x: -100, y: -10, z: 0 }],
      ['b1', { x: 100, y: 0, z: 0 }],
      ['lone', { x: 0, y: 80, z: 0 }],
    ]);
    const compact = compactClusterBoxes(nodes, positions, 1, 'cluster', 2);
    const [a, b, lone] = [rectOf(nodes.slice(0, 2), compact), rectOf([nodes[2]], compact), rectOf([nodes[3]], compact)];
    // much closer than they were
    const span = (rects: typeof a[]) => Math.max(...rects.map((r) => r.max.x)) - Math.min(...rects.map((r) => r.min.x)) + Math.max(...rects.map((r) => r.max.y)) - Math.min(...rects.map((r) => r.min.y));
    expect(span([a, b, lone])).toBeLessThan(0.5 * span([rectOf(nodes.slice(0, 2), positions), rectOf([nodes[2]], positions), rectOf([nodes[3]], positions)]));
    // and still apart, by the room between rectangles at least
    for (const [p, q] of [[a, b], [a, lone], [b, lone]] as const) expect(gapBetween(p, q)).toBeGreaterThanOrEqual(2 - 1e-6);
    // a group moves whole: its cards keep their places in it
    expect(compact.get('a1')!.y - compact.get('a2')!.y).toBeCloseTo(10);
  });
});

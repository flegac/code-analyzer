import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode } from '../graph/code-graph';
import { placeWithoutTests } from './place-projects';
import { cardsExtent, placeClusterGrid, placeTables } from './place-tables';

const card = (id: string, cluster: string): CodeNode => ({ id, kind: 'table', name: id, attrs: { cluster, cardWidth: 8, cardHeight: 4 } });
const reference = (source: string, target: string): CodeEdge => ({ source, target, kind: 'references' });
const graphOf = (nodes: CodeNode[], edges: CodeEdge[]): CodeGraph => ({ schema: 'code-graph/3', meta: { name: 'db', domain: 'database' }, nodes, edges });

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
    expect(Math.max(width / height, height / width)).toBeLessThan(1.3);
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

  it('keeps every pair of cluster regions apart in one region, without project blocks', () => {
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
    expect(placement.languageBoxes.length).toBe(0);
  });
});

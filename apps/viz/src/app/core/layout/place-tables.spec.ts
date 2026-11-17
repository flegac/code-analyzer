import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode } from '../graph/code-graph';
import { placeWithoutTests } from './place-projects';
import { cardsExtent, placeTables } from './place-tables';

const card = (id: string, cluster: string): CodeNode => ({ id, kind: 'table', name: id, attrs: { cluster, cardWidth: 8, cardHeight: 4 } });
const reference = (source: string, target: string): CodeEdge => ({ source, target, kind: 'references' });
const graphOf = (nodes: CodeNode[], edges: CodeEdge[]): CodeGraph => ({ schema: 'code-graph/3', meta: { name: 'db', domain: 'data-model' }, nodes, edges });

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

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
  const y = (id: string) => positions.get(id)!.y;

  it('sets a table above the tables it refers to, in a plane', () => {
    expect(y('line')).toBeGreaterThan(y('orders'));
    expect(y('orders')).toBeGreaterThan(y('customer'));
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
  it('stand in a box per group, side by side, every card inside its box', () => {
    const placement = placeWithoutTests(shop, options);

    expect(placement.blocks.map((block) => block.id).sort()).toEqual(['goods', 'sales']);
    for (const block of placement.blocks) {
      const inside = shop.nodes.filter((node) => placement.blockOf(node.id) === block.id);
      const { min, max } = cardsExtent(inside, placement.positions, 1);
      expect(min.x).toBeGreaterThanOrEqual(block.center.x - block.width / 2);
      expect(max.x).toBeLessThanOrEqual(block.center.x + block.width / 2);
      expect(min.y).toBeGreaterThanOrEqual(block.center.y - block.height / 2);
      expect(max.y).toBeLessThanOrEqual(block.center.y + block.height / 2);
    }
  });
});

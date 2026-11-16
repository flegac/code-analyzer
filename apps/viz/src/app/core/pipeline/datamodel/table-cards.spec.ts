import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode } from '../../graph/code-graph';
import { cardTables, columnRow } from './table-cards';
import { groupTables } from './table-groups';
import { KEY_TARGETS, decodeKeys } from '../../graph/table-keys';

const table = (id: string, schema = 'public'): CodeNode => ({ id: `${schema}::${id}`, kind: 'table', name: id, parent: schema, attrs: { relation: 'table' } });
const column = (table: string, name: string, attrs: CodeNode['attrs'] = {}, schema = 'public'): CodeNode => ({
  id: `${schema}::${table}/${name}`,
  kind: 'column',
  name,
  parent: `${schema}::${table}`,
  attrs: { type: 'integer', nullable: false, ...attrs },
});
const reference = (from: string, to: string): CodeEdge => ({ source: from, target: to, kind: 'references' });
const graphOf = (nodes: CodeNode[], edges: CodeEdge[]): CodeGraph => ({ schema: 'code-graph/3', meta: { name: 'shop', domain: 'data-model' }, nodes, edges });

const shop = graphOf(
  [
    { id: 'public', kind: 'schema', name: 'public' },
    table('customer'),
    column('customer', 'email', { type: 'text', position: 2 }),
    column('customer', 'id', { primaryKey: true, position: 1 }),
    table('orders'),
    column('orders', 'id', { primaryKey: true, position: 1 }),
    column('orders', 'customer_id', { foreignKey: true, position: 2 }),
    column('orders', 'note', { type: 'text', nullable: true, position: 3 }),
    table('line'),
    column('line', 'order_id', { primaryKey: true, foreignKey: true, position: 1 }),
    table('setting'),
  ],
  [reference('public::orders/customer_id', 'public::customer/id'), reference('public::line/order_id', 'public::orders/id')],
);

describe('cardTables', () => {
  const { graph, cards } = cardTables(shop);
  const card = (id: string) => graph.nodes.find((node) => node.id === id)!;

  it('gathers the columns into the card of their table, keys first', () => {
    expect(cards).toBe(4);
    expect(graph.nodes.some((node) => node.kind === 'column')).toBe(false);
    expect(card('public::orders').attrs).toMatchObject({ title: 'orders', stereotype: 'table', members: 3, dataNames: 'PK id integer\nFK customer_id integer\n   note text?' });
    expect(Number(card('public::orders').attrs?.['cardWidth'])).toBeGreaterThan(0);
  });

  it('turns the foreign keys into links between tables', () => {
    expect(graph.edges).toContainEqual(expect.objectContaining({ source: 'public::orders', target: 'public::customer', kind: 'references' }));
  });

  it('keeps on each card which of its columns leads to which table', () => {
    expect(decodeKeys(String(card('public::orders').attrs?.[KEY_TARGETS]))).toEqual([{ target: 'public::customer', columns: ['public::orders/customer_id'], inferred: false }]);
    expect(card('public::customer').attrs?.[KEY_TARGETS]).toBeUndefined();
  });

  it('draws the references read from the names of the columns only when asked', () => {
    const guessed = { ...shop, edges: shop.edges.map((edge, at) => (at === 0 ? { ...edge, confidence: 'heuristic' as const } : edge)) };
    const declaredOnly = cardTables(guessed, true, { declared: true, inferred: false }).graph;
    const all = cardTables(guessed).graph;

    expect(declaredOnly.edges.map((edge) => edge.source)).toEqual(['public::line']);
    expect(decodeKeys(String(all.nodes.find((node) => node.id === 'public::orders')!.attrs?.[KEY_TARGETS]))[0].inferred).toBe(true);
  });

  it('marks a column that is both key and reference', () => {
    expect(columnRow(column('line', 'order_id', { primaryKey: true, foreignKey: true }), false)).toBe('PF order_id');
    expect(columnRow(column('sat', 'position_hk', { foreignKey: true, inferredKey: true }), false)).toBe('fk position_hk');
  });
});

describe('groupTables', () => {
  it('groups the tables bound by keys, named after the most referenced, the others apart', () => {
    const { graph, groups } = groupTables(cardTables(shop).graph);
    const attrs = (id: string) => graph.nodes.find((node) => node.id === id)!.attrs!;

    expect(groups).toBe(2);
    expect(attrs('public::orders')['cluster']).toBe(attrs('public::customer')['cluster']);
    expect(attrs('public::orders')['clusterName']).toBe('orders');
    expect(attrs('public::setting')).toMatchObject({ cluster: 'standalone tables', clusterName: 'standalone tables' });
  });

  it('keeps the schemas apart, and names their groups after them', () => {
    const other = graphOf([table('customer'), table('audit', 'log'), { id: 'log', kind: 'schema', name: 'log' }], [{ source: 'log::audit', target: 'public::customer', kind: 'references' }]);
    const { graph } = groupTables(other);
    const cluster = (id: string) => graph.nodes.find((node) => node.id === id)!.attrs!['cluster'];

    expect(cluster('log::audit')).not.toBe(cluster('public::customer'));
    expect(String(graph.nodes.find((node) => node.id === 'log::audit')!.attrs!['clusterName'])).toMatch(/ \(log\)$/);
  });
});

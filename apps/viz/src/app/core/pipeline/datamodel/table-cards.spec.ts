import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeNode } from '../../../graph/model/code-graph';
import { cardTables, columnRow, shortType } from './table-cards';
import { groupTables } from './table-groups';
import { KEY_TARGETS, decodeKeys } from '../../../graph/model/table-keys';
import { graphOf as codeGraph } from '../../../../testing/fixtures';

const table = (id: string, schema = 'public'): CodeNode => ({ id: `${schema}::${id}`, kind: 'table', name: id, parent: schema, attrs: { relation: 'table' } });
const column = (table: string, name: string, attrs: CodeNode['attrs'] = {}, schema = 'public'): CodeNode => ({
  id: `${schema}::${table}/${name}`,
  kind: 'column',
  name,
  parent: `${schema}::${table}`,
  attrs: { type: 'integer', nullable: false, ...attrs },
});
const reference = (from: string, to: string): CodeEdge => ({ source: from, target: to, kind: 'references' });
const graphOf = (nodes: CodeNode[], edges: CodeEdge[] = []) => codeGraph(nodes, edges, { name: 'shop', domain: 'database' });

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

  it('keeps the size of a card whether it shows the types of its columns or not', () => {
    const plain = cardTables(shop, false).graph.nodes.find((node) => node.id === 'public::orders')!;
    expect(plain.attrs?.['dataNames']).toBe('PK id\nFK customer_id\n   note');
    expect([plain.attrs?.['cardWidth'], plain.attrs?.['cardHeight']]).toEqual([card('public::orders').attrs?.['cardWidth'], card('public::orders').attrs?.['cardHeight']]);
  });

  it('shows the SQL types by their short names, their size kept', () => {
    expect(shortType('character varying')).toBe('varchar');
    expect(shortType('character varying(255)')).toBe('varchar(255)');
    expect(shortType('timestamp with time zone')).toBe('timestamptz');
    expect(shortType('timestamp(3) with time zone')).toBe('timestamptz(3)');
    expect(shortType('numeric(10,2)')).toBe('numeric(10,2)');
    expect(shortType('JSONB')).toBe('jsonb');
  });

  it('gathers the columns into the card of their table, keys first', () => {
    expect(cards).toBe(4);
    expect(graph.nodes.some((node) => node.kind === 'column')).toBe(false);
    expect(card('public::orders').attrs).toMatchObject({ title: 'orders', stereotype: 'table', members: 3, dataNames: 'PK id          int\nFK customer_id int\n   note        text null' });
    expect(Number(card('public::orders').attrs?.['cardWidth'])).toBeGreaterThan(0);
    // a table is judged by the audit of its design, not as a card rebuilt from code
    expect(card('public::orders').attrs?.['displacement']).toBeUndefined();
  });

  it('turns the foreign keys into links between tables', () => {
    expect(graph.edges).toContainEqual(expect.objectContaining({ source: 'public::orders', target: 'public::customer', kind: 'references' }));
  });

  it('keeps on each card which of its columns leads to which table, and to which of its columns', () => {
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
  it('groups the tables bound by keys, named after the most referenced; a table alone in its group is in none', () => {
    const { graph, groups } = groupTables(cardTables(shop).graph);
    const attrs = (id: string) => graph.nodes.find((node) => node.id === id)!.attrs!;

    expect(groups).toBe(1);
    expect(attrs('public::orders')['cluster']).toBe(attrs('public::customer')['cluster']);
    expect(attrs('public::orders')['clusterName']).toBe('orders');
    // the only table bound to nothing
    expect(attrs('public::setting')['cluster']).toBeUndefined();
  });

  it('keeps the schemas apart, and names their groups after them', () => {
    const other = graphOf(
      [table('customer'), table('orders'), table('audit', 'log'), table('trail', 'log'), { id: 'log', kind: 'schema', name: 'log' }],
      [
        { source: 'log::audit', target: 'public::customer', kind: 'references' },
        { source: 'public::orders', target: 'public::customer', kind: 'references' },
        { source: 'log::trail', target: 'log::audit', kind: 'references' },
      ],
    );
    const { graph } = groupTables(other);
    const cluster = (id: string) => graph.nodes.find((node) => node.id === id)!.attrs!['cluster'];

    expect(cluster('log::audit')).not.toBe(cluster('public::customer'));
    expect(String(graph.nodes.find((node) => node.id === 'log::audit')!.attrs!['clusterName'])).toMatch(/ \(log\)$/);
  });
});

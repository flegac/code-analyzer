import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode } from '../../graph/code-graph';
import { markDataVault, prefixList, vaultKindOf } from './data-vault';

const table = (name: string): CodeNode => ({ id: `db::public.${name}`, kind: 'table', name, parent: 'db::public' });
const reference = (source: string, target: string, count = 1): CodeEdge => ({ source: `db::public.${source}`, target: `db::public.${target}`, kind: 'references', count });
const graphOf = (nodes: CodeNode[], edges: CodeEdge[]): CodeGraph => ({
  schema: 'code-graph/3',
  meta: { name: 'db', domain: 'data-model' },
  nodes: [{ id: 'db::public', kind: 'schema', name: 'public' }, ...nodes],
  edges,
});

describe('vaultKindOf', () => {
  it('reads what a table is from the prefix of its name, whatever its case', () => {
    expect(vaultKindOf('HUB_Customer')).toEqual({ kind: 'hub', stem: 'customer' });
    expect(vaultKindOf('link_order_customer').kind).toBe('link');
    expect(vaultKindOf('sat_customer_details')).toEqual({ kind: 'satellite', stem: 'customer_details' });
    expect(vaultKindOf('lsat_order_customer').kind).toBe('satellite');
    expect(vaultKindOf('orders').kind).toBe('other');
    expect(vaultKindOf('hub_').kind).toBe('other');
  });

  it('takes the prefixes it is given', () => {
    expect(vaultKindOf('x_customer', { hub: prefixList(' X_ ,'), link: [], satellite: [] }).kind).toBe('hub');
  });
});

describe('markDataVault', () => {
  const vault = graphOf(
    ['hub_customer', 'hub_order', 'link_order_customer', 'sat_customer', 'sat_customer_address', 'lsat_order_customer', 'sat_order', 'calendar'].map(table),
    [
      reference('link_order_customer', 'hub_customer'),
      reference('link_order_customer', 'hub_order'),
      reference('sat_customer', 'hub_customer'),
      reference('lsat_order_customer', 'link_order_customer', 2),
      reference('lsat_order_customer', 'hub_order'),
    ],
  );
  const { graph, counts, clusters } = markDataVault(vault);
  const attrs = (name: string) => graph.nodes.find((node) => node.name === name)!.attrs ?? {};

  it('counts the hubs, the links, the satellites and the other tables', () => {
    expect(counts).toEqual({ hub: 2, link: 1, satellite: 4, other: 1 });
    expect(clusters).toBe(3);
  });

  it('puts a satellite with the hub or link it refers to the most', () => {
    expect(attrs('sat_customer')['cluster']).toBe('hub_customer');
    expect(attrs('lsat_order_customer')['cluster']).toBe('link_order_customer');
    expect(attrs('link_order_customer')['cluster']).toBe('link_order_customer');
  });

  it('puts a satellite that refers to none with the hub its name starts with', () => {
    expect(attrs('sat_customer_address')['cluster']).toBe('hub_customer');
    expect(attrs('sat_order')['cluster']).toBe('hub_order');
  });

  it('leaves the other tables in no cluster, and says on each card what it is', () => {
    expect(attrs('calendar')['cluster']).toBeUndefined();
    expect(attrs('calendar')['vault']).toBe('other');
    expect(attrs('hub_order')['stereotype']).toBe('hub');
    expect(attrs('lsat_order_customer')['vault']).toBe('satellite');
  });
});

import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { DEFAULT_PREFIXES, markDataVault, prefixList, vaultKindOf, vaultLayerOf } from './data-vault';

const table = (name: string): CodeNode => ({ id: `db::public.${name}`, kind: 'table', name, parent: 'db::public' });
const reference = (source: string, target: string, count = 1): CodeEdge => ({ source: `db::public.${source}`, target: `db::public.${target}`, kind: 'references', count });
const graphOf = (nodes: CodeNode[], edges: CodeEdge[]): CodeGraph => ({
  schema: 'code-graph/3',
  meta: { name: 'db', domain: 'database' },
  nodes: [{ id: 'db::public', kind: 'schema', name: 'public' }, ...nodes],
  edges,
});

describe('vaultKindOf', () => {
  it('reads what a table is from the prefix of its name, whatever its case', () => {
    expect(vaultKindOf('HUB_Customer')).toEqual({ kind: 'hub', stem: 'customer' });
    expect(vaultKindOf('link_order_customer').kind).toBe('link');
    expect(vaultKindOf('sat_customer_details')).toEqual({ kind: 'satellite', stem: 'customer_details' });
    expect(vaultKindOf('lsat_order_customer').kind).toBe('satellite');
    expect(vaultKindOf('pit_customer')).toEqual({ kind: 'pit', stem: 'customer' });
    expect(vaultKindOf('bridge_customer_order').kind).toBe('bridge');
    expect(vaultKindOf('brg_customer_order').kind).toBe('bridge');
    expect(vaultKindOf('orders').kind).toBe('other');
    expect(vaultKindOf('hub_').kind).toBe('other');
  });

  it('takes the prefixes it is given', () => {
    expect(vaultKindOf('x_customer', { ...DEFAULT_PREFIXES, hub: prefixList(' X_ ,') }).kind).toBe('hub');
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
    expect(counts).toEqual({ hub: 2, link: 1, pit: 0, bridge: 0, satellite: 4, other: 1 });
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

describe('vaultLayerOf', () => {
  it('reads the layer from the name of the schema, the longest word winning', () => {
    expect(vaultLayerOf('raw_vault', 'hub_x', 'hub')).toBe('Raw Vault');
    expect(vaultLayerOf('business_vault', 'sat_x', 'satellite')).toBe('Business Vault');
    expect(vaultLayerOf('edw_stg', 'orders', 'other')).toBe('Staging');
    expect(vaultLayerOf('mart', 'opening', 'other')).toBe('Information Mart');
    expect(vaultLayerOf('reference', 'ref_speed', 'other')).toBe('Reference');
  });

  it('falls back on the prefix of the name, then on an explicit mark, then on the raw vault', () => {
    expect(vaultLayerOf('public', 'pit_customer', 'pit')).toBe('Raw Vault');
    expect(vaultLayerOf('public', 'pit_customer', 'other')).toBe('Other');
    expect(vaultLayerOf('public', 'brg_customer_order', 'bridge')).toBe('Raw Vault');
    expect(vaultLayerOf('public', 'dim_customer', 'other')).toBe('Information Mart');
    expect(vaultLayerOf('public', 'hub_customer', 'hub')).toBe('Raw Vault');
    expect(vaultLayerOf('control', 'delivery', 'other')).toBe('Other');
  });

  it('reads an explicit business vault mark in the name, as a prefix or a suffix', () => {
    expect(vaultLayerOf('raw_vault', 'hub_biz_customer', 'hub')).toBe('Business Vault');
    expect(vaultLayerOf('raw_vault', 'sat_customer_biz', 'satellite')).toBe('Business Vault');
    expect(vaultLayerOf('public', 'link_biz_customer_order', 'link')).toBe('Business Vault');
    expect(vaultLayerOf('public', 'pit_customer', 'pit')).toBe('Raw Vault');
  });
});

describe('markDataVault, in layers', () => {
  const inSchema = (schema: string, name: string): CodeNode => ({ id: `db::${schema}.${name}`, kind: 'table', name, parent: `db::${schema}` });
  const graph: CodeGraph = {
    schema: 'code-graph/3',
    meta: { name: 'db', domain: 'database' },
    nodes: [
      { id: 'db::raw_vault', kind: 'schema', name: 'raw_vault' },
      { id: 'db::business_vault', kind: 'schema', name: 'business_vault' },
      inSchema('raw_vault', 'hub_customer'),
      inSchema('raw_vault', 'sat_customer'),
      inSchema('business_vault', 'sat_customer_score'),
    ],
    edges: [
      { source: 'db::raw_vault.sat_customer', target: 'db::raw_vault.hub_customer', kind: 'references' },
      { source: 'db::business_vault.sat_customer_score', target: 'db::raw_vault.hub_customer', kind: 'references' },
    ],
  };

  it('tells each table its layer, and keeps each cluster in one layer', () => {
    const { graph: marked, layers } = markDataVault(graph);
    const attrs = (name: string) => marked.nodes.find((node) => node.name === name)?.attrs ?? {};
    expect(attrs('hub_customer')['vaultLayer']).toBe('Raw Vault');
    expect(attrs('sat_customer_score')['vaultLayer']).toBe('Business Vault');
    expect(attrs('sat_customer')['cluster']).toBe('hub_customer');
    expect(attrs('sat_customer_score')['cluster']).toBeUndefined();
    // no cluster across layers, but the satellite still knows the hub whose colour it takes
    expect(attrs('sat_customer_score')['vaultAnchor']).toBe('db::raw_vault.hub_customer');
    expect(layers).toEqual({ 'Raw Vault': 2, 'Business Vault': 1 });
  });

  it('tells no layer without the patterns, the clusters reaching over the schemas', () => {
    const { graph: marked } = markDataVault(graph, undefined, null);
    const score = marked.nodes.find((node) => node.name === 'sat_customer_score')!;
    expect(score.attrs?.['vaultLayer']).toBeUndefined();
    expect(score.attrs?.['cluster']).toBe('hub_customer');
  });

  it('keeps what the parser wrote on a table, even when its name says otherwise', () => {
    const parsed: CodeGraph = {
      ...graph,
      nodes: graph.nodes.map((node) =>
        node.name === 'sat_customer_score'
          ? { ...node, attrs: { vault: 'pit', vaultLayer: 'Business Vault', vaultConfidence: 'schema' } }
          : node,
      ),
    };
    const { graph: marked, counts } = markDataVault(parsed);
    const pit = marked.nodes.find((node) => node.name === 'sat_customer_score')!;
    expect(pit.attrs?.['vault']).toBe('pit');
    expect(pit.attrs?.['stereotype']).toBe('pit');
    expect(pit.attrs?.['vaultLayer']).toBe('Business Vault');
    expect(pit.attrs?.['vaultConfidence']).toBe('schema');
    expect(pit.attrs?.['cluster']).toBeUndefined();
    expect(counts.pit).toBe(1);
    expect(counts.satellite).toBe(1);
  });
});

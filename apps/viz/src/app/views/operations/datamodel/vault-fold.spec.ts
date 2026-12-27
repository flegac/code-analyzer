import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { NAME_SEPARATOR } from '../../../graph/model/data-class';
import { KEY_TARGETS, decodeKeys, encodeKeys } from '../../../graph/model/table-keys';
import { foldVaultClusters, foldableVaultClusters } from './vault-fold';

const table = (id: string, kind: string, cluster: string, rows: string[]): CodeNode => ({
  id,
  kind: 'table',
  name: id,
  attrs: {
    title: id,
    stereotype: kind,
    vault: kind,
    vaultLayer: 'Raw Vault',
    cluster,
    clusterName: cluster,
    dataNames: rows.join(NAME_SEPARATOR),
    dataIds: rows.map((row) => `${id}/${row.replace(/^(PF|PK|FK|fk)\s+/, '').split(/\s+/)[0]}`).join(NAME_SEPARATOR),
    members: rows.length,
    cardWidth: 8,
    cardHeight: 2,
    occupies: 2,
    ...(id === 'sat_customer_name'
      ? {
          [KEY_TARGETS]: encodeKeys([
            { target: 'hub_customer', columns: [`${id}/customer_hk`], inferred: false },
            { target: 'dim_customer', columns: [`${id}/customer_hk`], inferred: false },
          ]),
        }
      : {}),
  },
});

const graph: CodeGraph = {
  schema: 'code-graph/3',
  meta: { name: 'dv', domain: 'database' },
  nodes: [
    table('hub_customer', 'hub', 'hub_customer', ['PK customer_hk int']),
    table('sat_customer_name', 'satellite', 'hub_customer', ['FK customer_hk int', 'name varchar', 'load_dts timestamp']),
    table('sat_customer_score', 'satellite', 'hub_customer', ['FK customer_hk int', 'score int']),
    table('dim_customer', 'other', '', ['PK customer_hk int']),
  ],
  edges: [
    { source: 'sat_customer_name', target: 'hub_customer', kind: 'references' },
    { source: 'sat_customer_score', target: 'hub_customer', kind: 'references' },
    { source: 'dim_customer', target: 'hub_customer', kind: 'references' },
  ] as CodeEdge[],
};

describe('foldVaultClusters', () => {
  it('leaves the graph as it is when no cluster is folded, or none is known', () => {
    expect(foldVaultClusters(graph, new Set())).toBe(graph);
    expect(foldVaultClusters(graph, new Set(['unknown']))).toBe(graph);
  });

  it('merges the satellites into the hub card, keeping where each field comes from', () => {
    const folded = foldVaultClusters(graph, new Set(['hub_customer']));
    expect(folded.nodes.map((node) => node.id)).toEqual(['hub_customer', 'dim_customer']);
    const hub = folded.nodes[0];
    expect(hub.attrs?.['foldedCluster']).toBe('hub_customer');
    expect(hub.attrs?.['cluster']).toBeUndefined();
    expect(String(hub.attrs?.['dataNames']).split(NAME_SEPARATOR)).toEqual([
      'PK customer_hk int',
      'sat_customer_name · name varchar',
      'sat_customer_score · score int',
    ]);
    expect(hub.attrs?.['members']).toBe(3);
    expect(Number(hub.attrs?.['cardHeight'])).toBeGreaterThan(2);
    expect(Number(hub.attrs?.['cardWidth'])).toBeGreaterThan(8);
    expect(decodeKeys(String(hub.attrs?.[KEY_TARGETS]))).toEqual([{ target: 'dim_customer', columns: ['sat_customer_name/customer_hk'], inferred: false }]);
  });

  it('brings the links of the satellites to the hub, and drops those inside the cluster', () => {
    const folded = foldVaultClusters(graph, new Set(['hub_customer']));
    expect(folded.edges).toEqual([{ source: 'dim_customer', target: 'hub_customer', kind: 'references' }]);
  });

  it('leaves a hub or a link with no satellite as a plain card', () => {
    const alone: CodeGraph = {
      ...graph,
      nodes: [...graph.nodes.filter((node) => node.attrs?.['cluster'] !== 'hub_customer'), table('hub_alone', 'hub', 'hub_alone', ['PK alone_hk int'])],
    };
    expect([...foldableVaultClusters(alone)]).toEqual([]);
    const folded = foldVaultClusters(alone, new Set(['hub_alone']));
    expect(folded).toBe(alone);
  });

  it('keeps the other clusters as they are', () => {
    const other: CodeGraph = {
      ...graph,
      nodes: [...graph.nodes, table('hub_order', 'hub', 'hub_order', ['PK order_hk int'])],
    };
    const folded = foldVaultClusters(other, new Set(['hub_customer']));
    expect(folded.nodes.find((node) => node.id === 'hub_order')?.attrs?.['cluster']).toBe('hub_order');
  });
});

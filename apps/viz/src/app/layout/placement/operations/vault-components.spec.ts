import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { VAULT_ANCHOR_ATTRIBUTE, VAULT_ATTRIBUTE } from '../../../graph/model/vault';
import { LOOSE_ZONE, bandVaultLayers, orderVaultBands, vaultComponents, type BandedLayer } from './vault-components';
import type { Placement } from './placement';

const table = (id: string, kind: string, layer: string, anchor?: string): CodeNode => ({
  id,
  kind: 'table',
  name: id,
  attrs: { [VAULT_ATTRIBUTE]: kind, vaultLayer: layer, cardWidth: 4, cardHeight: 2, ...(anchor ? { [VAULT_ANCHOR_ATTRIBUTE]: anchor } : {}) },
});
const edge = (source: string, target: string): CodeEdge => ({ source, target, kind: 'references' });

const graph: CodeGraph = {
  schema: 'code-graph/3',
  meta: { name: 'dv', domain: 'database' },
  nodes: [
    table('hub_a', 'hub', 'Raw Vault'),
    table('link_ab', 'link', 'Raw Vault'),
    table('hub_b', 'hub', 'Raw Vault'),
    table('hub_c', 'hub', 'Raw Vault'),
    table('link_cd', 'link', 'Business Vault'),
    table('hub_d', 'hub', 'Business Vault'),
    table('sat_a', 'satellite', 'Staging', 'hub_a'),
    table('loose', 'other', 'Other'),
  ],
  edges: [edge('link_ab', 'hub_a'), edge('link_ab', 'hub_b'), edge('link_cd', 'hub_c'), edge('link_cd', 'hub_d')],
};

describe('vaultComponents', () => {
  it('groups the structural tables that are linked, and leaves the others in their own zones', () => {
    const zones = vaultComponents(graph);
    expect(zones.get('hub_a')).toBe(zones.get('link_ab'));
    expect(zones.get('hub_a')).toBe(zones.get('hub_b'));
    expect(zones.get('hub_c')).toBe(zones.get('link_cd'));
    expect(zones.get('hub_c')).toBe(zones.get('hub_d'));
    expect(zones.get('hub_a')).not.toBe(zones.get('hub_c'));
    // the satellite follows the hub it describes even though it stands in another layer
    expect(zones.get('sat_a')).toBe(zones.get('hub_a'));
    expect(zones.get('loose')).toBe(LOOSE_ZONE);
  });

  it('joins tables through references between their columns, and lets a staging table follow its target', () => {
    const column = (id: string, parent: string): CodeNode => ({ id, kind: 'column', name: id, parent });
    const colGraph: CodeGraph = {
      schema: 'code-graph/3',
      meta: { name: 'dv', domain: 'database' },
      nodes: [
        table('hub', 'hub', 'Raw Vault'),
        table('link', 'link', 'Raw Vault'),
        table('stg', 'other', 'Staging'),
        column('hub/k', 'hub'),
        column('link/k', 'link'),
        column('stg/k', 'stg'),
      ],
      edges: [edge('link/k', 'hub/k'), edge('stg/k', 'hub/k')],
    };
    const zones = vaultComponents(colGraph);
    expect(zones.get('hub')).toBe(zones.get('link'));
    expect(zones.get('stg')).toBe(zones.get('hub'));
    expect(zones.get('stg/k')).toBe(zones.get('stg'));
  });
});

describe('bandVaultLayers', () => {
  const placement = (positions: ReadonlyMap<string, { x: number; y: number; z: number }>): Placement => ({
    kind: 'whole',
    systems: [],
    solarClusters: [],
    blocks: [],
    languageBoxes: [],
    positions,
    systemOf: () => undefined,
    blockOf: () => undefined,
    positionOf: (id) => positions.get(id),
  });

  it('gives each component the same horizontal band in every layer', () => {
    const zones = vaultComponents(graph);
    const raw = [
      { id: 'hub_a', y: 2 },
      { id: 'link_ab', y: -2 },
      { id: 'hub_c', y: 1 },
      { id: 'hub_d', y: -1 },
    ];
    const layers: BandedLayer[] = [
      {
        nodes: raw.map(({ id }) => graph.nodes.find((node) => node.id === id)!),
        placement: placement(new Map(raw.map(({ id, y }) => [id, { x: 0, y, z: 0 }] as const))),
        min: { x: 0, y: 0, z: 0 },
        max: { x: 0, y: 0, z: 0 },
      },
    ];
    bandVaultLayers(layers, zones, 1, 'cluster', 2);
    const at = (id: string) => layers[0].placement.positionOf(id)!.y;
    // the two components are stacked; none of their cards share a band
    const first = zones.get('hub_a')!;
    const second = zones.get('hub_c')!;
    expect(Math.max(at('hub_a'), at('link_ab'))).toBeLessThan(Math.min(at('hub_c'), at('hub_d')));
    expect(at('hub_a')).not.toBe(at('link_ab'));
    expect(first).not.toBe(second);
    expect(layers[0].max.y - layers[0].min.y).toBeGreaterThan(0);
  });

  it('sets one component in the same band in every layer', () => {
    const zones = vaultComponents(graph);
    const layerOf = (rows: readonly { id: string; y: number }[]): BandedLayer => ({
      nodes: rows.map(({ id }) => graph.nodes.find((node) => node.id === id)!),
      placement: placement(new Map(rows.map(({ id, y }) => [id, { x: 0, y, z: 0 }] as const))),
      min: { x: 0, y: 0, z: 0 },
      max: { x: 0, y: 0, z: 0 },
    });
    // the same component (hub_a and its satellite) sits in two layers, at different heights before banding
    const layers = [
      layerOf([{ id: 'hub_a', y: 0 }, { id: 'hub_c', y: 20 }]),
      layerOf([{ id: 'sat_a', y: -10 }, { id: 'hub_d', y: 10 }]),
    ];
    bandVaultLayers(layers, zones, 1, 'cluster', 2);
    const y = (layer: number, id: string) => layers[layer].placement.positionOf(id)!.y;
    // hub_a and its satellite share the first band; hub_c and hub_d share the second, in both layers
    const first = Math.max(y(0, 'hub_a'), y(1, 'sat_a'));
    const second = Math.min(y(0, 'hub_c'), y(1, 'hub_d'));
    expect(y(0, 'hub_a')).toBeLessThan(second);
    expect(y(1, 'sat_a')).toBeLessThan(second);
    expect(y(0, 'hub_c')).toBeGreaterThan(first);
    expect(y(1, 'hub_d')).toBeGreaterThan(first);
  });
});

describe('orderVaultBands', () => {
  it('moves the tables of a peripheral layer to the height of the vault tables they link to, keeping the core still', () => {
    // one component: two hubs joined by a link; two staging tables, each linked to one of the hubs
    const core: CodeGraph = {
      schema: 'code-graph/3',
      meta: { name: 'dv', domain: 'database' },
      nodes: [
        table('hub_top', 'hub', 'Raw Vault'),
        table('hub_bottom', 'hub', 'Raw Vault'),
        table('link', 'link', 'Raw Vault'),
        table('stg_top', 'other', 'Staging'),
        table('stg_bottom', 'other', 'Staging'),
      ],
      edges: [edge('link', 'hub_top'), edge('link', 'hub_bottom'), edge('hub_top', 'stg_top'), edge('hub_bottom', 'stg_bottom')],
    };
    const projectOf = new Map(core.nodes.map((node) => [node.id, node.attrs?.['vaultLayer'] as string] as const));
    const zones = vaultComponents(core);
    expect(new Set(zones.values()).size).toBe(1);
    // the staging tables start in the wrong order, their links crossing
    const positions = new Map([
      ['hub_top', { x: 0, y: 10, z: 0 }],
      ['hub_bottom', { x: 0, y: -10, z: 0 }],
      ['link', { x: 0, y: 0, z: 0 }],
      ['stg_top', { x: 20, y: -10, z: 0 }],
      ['stg_bottom', { x: 20, y: 10, z: 0 }],
    ]);
    orderVaultBands(core, positions, projectOf, zones, new Set(), 1, 1);
    // the core did not move, and the staging tables swapped so each faces the hub it links to
    expect(positions.get('hub_top')!.y).toBe(10);
    expect(positions.get('hub_bottom')!.y).toBe(-10);
    expect(positions.get('stg_top')!.y).toBeGreaterThan(positions.get('stg_bottom')!.y);
  });
});

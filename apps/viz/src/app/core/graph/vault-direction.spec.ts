import { describe, expect, it } from 'vitest';

import type { VaultKind, VaultLayer } from './vault';
import { VAULT_ATTRIBUTE, VAULT_LAYER_ATTRIBUTE } from './vault';
import { arrowLayer, flipsVaultArrow } from './vault-direction';
import { GraphNode } from './graph-node';

/** A table of a vault, with its kind and its layer. */
const table = (kind: VaultKind | null, layer: VaultLayer | null): GraphNode => {
  const node = new GraphNode(`${kind ?? 'plain'} in ${layer ?? 'no layer'}`);
  if (kind !== null) node.write(VAULT_ATTRIBUTE, kind);
  if (layer !== null) node.write(VAULT_LAYER_ATTRIBUTE, layer);
  return node;
};

const flipped = (fromKind: VaultKind | null, fromLayer: VaultLayer | null, toKind: VaultKind | null, toLayer: VaultLayer | null): boolean => flipsVaultArrow(table(fromKind, fromLayer), table(toKind, toLayer));

describe('flipsVaultArrow', () => {
  it('turns the arrow towards a satellite, from the hub or the link that knows it', () => {
    expect(flipped('satellite', 'Raw Vault', 'hub', 'Raw Vault')).toBe(true);
    expect(flipped('satellite', 'Raw Vault', 'link', 'Raw Vault')).toBe(true);
    expect(flipped('hub', 'Raw Vault', 'hub', 'Raw Vault')).toBe(false);
  });

  it('keeps the arrow on a link that points to a hub, and on one that goes to another satellite', () => {
    expect(flipped('link', 'Raw Vault', 'hub', 'Raw Vault')).toBe(false);
    expect(flipped('hub', 'Raw Vault', 'satellite', 'Raw Vault')).toBe(false);
    expect(flipped('link', 'Raw Vault', 'link', 'Raw Vault')).toBe(false);
  });

  it('points across the layers from the right to the left, never the other way', () => {
    expect(flipped('other', 'Information Mart', 'other', 'Business Vault')).toBe(false);
    expect(flipped('other', 'Business Vault', 'other', 'Information Mart')).toBe(true);
    expect(flipped('satellite', 'Raw Vault', 'other', 'Staging')).toBe(false);
    expect(flipped('other', 'Staging', 'satellite', 'Raw Vault')).toBe(true);
  });

  it('makes every layer point towards Other', () => {
    expect(flipped('other', 'Raw Vault', 'other', 'Other')).toBe(false);
    expect(flipped('other', 'Other', 'other', 'Raw Vault')).toBe(true);
  });

  it('points a point-in-time or a bridge table towards the satellites it builds on', () => {
    expect(flipped('pit', 'Business Vault', 'satellite', 'Business Vault')).toBe(false);
    expect(flipped('satellite', 'Business Vault', 'bridge', 'Business Vault')).toBe(true);
    expect(flipped('pit', 'Business Vault', 'hub', 'Raw Vault')).toBe(false);
  });

  it('leaves the tables that are no part of a vault alone', () => {
    expect(flipped(null, null, null, null)).toBe(false);
    expect(flipped('other', 'Other', 'other', 'Other')).toBe(false);
  });
});

describe('arrowLayer', () => {
  it('is the layer the arrow visually leaves, even when the reference is drawn backwards', () => {
    // Staging → Raw Vault is reversed, so the arrow points into Staging and comes from Raw Vault
    expect(arrowLayer(table('other', 'Staging'), table('hub', 'Raw Vault'))).toBe('Raw Vault');
    expect(arrowLayer(table('hub', 'Raw Vault'), table('other', 'Staging'))).toBe('Raw Vault');
    // the mart points back to the business vault
    expect(arrowLayer(table('other', 'Information Mart'), table('other', 'Business Vault'))).toBe('Information Mart');
    expect(arrowLayer(table('hub', 'Raw Vault'), table('other', 'Other'))).toBe('Raw Vault');
  });
});

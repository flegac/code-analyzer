/** What a table is in a Data Vault: a hub (business keys), a link (between hubs), a satellite (the history of a hub or a link), a point-in-time or a bridge table (business structures built on satellites), or none of them. */
export type VaultKind = 'hub' | 'link' | 'pit' | 'bridge' | 'satellite' | 'other';
/** The kinds a table can be told by a prefix of its name; `other` is the rest. */
export const VAULT_KINDS = ['hub', 'link', 'pit', 'bridge', 'satellite'] as const;

/** The attribute telling what a table is in the Data Vault. */
export const VAULT_ATTRIBUTE = 'vault';
/** The attribute telling the layer of the Data Vault architecture a table stands in (one of `VAULT_LAYERS`). */
export const VAULT_LAYER_ATTRIBUTE = 'vaultLayer';
/** The hub or link a satellite describes, even when it stands in another layer and is in no cluster of its own. */
export const VAULT_ANCHOR_ATTRIBUTE = 'vaultAnchor';
/** Where the parser read the layer from: the schema, the name of the table, or the kind of vault table. */
export const VAULT_CONFIDENCE_ATTRIBUTE = 'vaultConfidence';
export type VaultConfidence = 'schema' | 'name' | 'default';
export const VAULT_CONFIDENCES: readonly VaultConfidence[] = ['schema', 'name', 'default'];

/** The layers of a Data Vault architecture, in the order the data flows through them; the last two stand beside it. */
export const VAULT_LAYERS = ['Landing', 'Staging', 'Raw Vault', 'Business Vault', 'Information Mart', 'Reference', 'Other'] as const;
export type VaultLayer = (typeof VAULT_LAYERS)[number];

/** Where a layer stands in the flow of the data, an unknown one last. */
export const layerRank = (layer: string): number => {
  const rank = (VAULT_LAYERS as readonly string[]).indexOf(layer);
  return rank < 0 ? VAULT_LAYERS.length : rank;
};

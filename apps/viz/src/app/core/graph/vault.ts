/** What a table is in a Data Vault: a hub (business keys), a link (between hubs), a satellite (the history of a hub or a link), or none of them. */
export type VaultKind = 'hub' | 'link' | 'satellite' | 'other';

/** The attribute telling what a table is in the Data Vault. */
export const VAULT_ATTRIBUTE = 'vault';

/** The attribute telling the layer of the Data Vault architecture a table stands in (one of `VAULT_LAYERS`). */
export const VAULT_LAYER_ATTRIBUTE = 'vaultLayer';

/** The layers of a Data Vault architecture, in the order the data flows through them; the last two stand beside it. */
export const VAULT_LAYERS = ['Landing', 'Staging', 'Raw Vault', 'Business Vault', 'Information Mart', 'Reference', 'Other'] as const;
export type VaultLayer = (typeof VAULT_LAYERS)[number];

/** Where a layer stands in the flow of the data, an unknown one last. */
export const layerRank = (layer: string): number => {
  const rank = (VAULT_LAYERS as readonly string[]).indexOf(layer);
  return rank < 0 ? VAULT_LAYERS.length : rank;
};

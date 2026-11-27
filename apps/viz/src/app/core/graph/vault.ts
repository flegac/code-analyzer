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

/**
 * The colours of the layers, in the order the data flows: cool to warm from Landing to the Mart, a step of hue apart
 * each (blue, cyan, green, yellow, orange) so that neighbouring layers never read as shades of one another. Reference
 * and Other stand beside the flow and get colours of their own: a pink off the progression, and a neutral grey.
 */
export const VAULT_LAYER_COLORS: Readonly<Record<VaultLayer, string>> = {
  Landing: '#5b7cff',
  Staging: '#22d3ee',
  'Raw Vault': '#22c55e',
  'Business Vault': '#facc15',
  'Information Mart': '#f97316',
  Reference: '#ff4fa3',
  Other: '#a1a1aa',
};

/**
 * The colour of a layer, null when a table stands in none: the one colour of the layer, worn by the frame of its box and
 * by the arrows leaving it for another layer.
 */
export const vaultLayerColor = (layer: string | null | undefined): string | null => (layer == null ? null : (VAULT_LAYER_COLORS[layer as VaultLayer] ?? null));

/**
 * The layers in the order they are built: the heart of the vault first, so that the other layers settle around it, and
 * the annex last. This is not the order they are drawn in (see `VAULT_LAYERS`).
 */
export const VAULT_BUILD_ORDER = ['Raw Vault', 'Staging', 'Business Vault', 'Information Mart', 'Landing', 'Reference', 'Other'] as const;

/** The layer of the tables that stand in no layer of the vault: the annex, under the flow. */
export const ANNEX_LAYER = 'Other';

/**
 * The box of the annex holding the tables of `schema`: each schema outside the vault has a box of its own, under the
 * layers it is linked to. Its id ends with the schema, so that the caption of the box is the name of the schema.
 */
export const annexBlockId = (schema: string): string => `${ANNEX_LAYER}/${schema}`;

/** Whether a box of the vault view is one of the annex: `Other`, or the box of a schema outside the vault. */
export const isAnnexBlock = (id: string): boolean => id === ANNEX_LAYER || id.startsWith(`${ANNEX_LAYER}/`);

/** The layer a box of the vault view stands for: the boxes of the schemas outside the vault are all of the annex. */
export const layerOfBlock = (id: string): string => (isAnnexBlock(id) ? ANNEX_LAYER : id);

/** Where a layer stands in the build order, unknown ones with the annex at the end. */
export const vaultBuildRank = (layer: string): number => {
  const rank = (VAULT_BUILD_ORDER as readonly string[]).indexOf(layer);
  return rank < 0 ? VAULT_BUILD_ORDER.length : rank;
};

/** Where a layer stands in the flow of the data, an unknown one last. */
export const layerRank = (layer: string): number => {
  const rank = (VAULT_LAYERS as readonly string[]).indexOf(layer);
  return rank < 0 ? VAULT_LAYERS.length : rank;
};

/** The layers that hold the structure of the vault: they are set first, and the others settle around them. */
export const VAULT_CORE_LAYERS: ReadonlySet<string> = new Set(['Raw Vault', 'Business Vault']);

/** Whether a layer is one of the heart of the vault, whose cards stand still while the other layers are set against it. */
export const isVaultCoreLayer = (layer: string | null | undefined): boolean => layer != null && VAULT_CORE_LAYERS.has(layer);

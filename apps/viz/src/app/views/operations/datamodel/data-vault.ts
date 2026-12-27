import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { isRelation } from '../../../graph/model/domain';
import { VAULT_ANCHOR_ATTRIBUTE, VAULT_ATTRIBUTE, VAULT_CONFIDENCE_ATTRIBUTE, VAULT_KINDS, VAULT_LAYER_ATTRIBUTE, VAULT_LAYERS, type VaultKind, type VaultLayer } from '../../../graph/model/vault';
import type { BlockDefinition, BlockOutput, Params } from '../block';

/** The prefixes of the names of each kind of table, lower case. */
export type VaultPrefixes = Record<(typeof VAULT_KINDS)[number], readonly string[]>;

export const DEFAULT_PREFIXES: VaultPrefixes = {
  hub: ['hub_', 'h_'],
  link: ['link_', 'lnk_', 'l_'],
  pit: ['pit_'],
  bridge: ['brg_', 'bridge_'],
  satellite: ['sat_', 's_', 'lsat_', 'msat_', 'esat_', 'ma_sat_'],
};

/** A comma separated list of prefixes, lower case, without the empty ones. */
export const prefixList = (text: string): string[] =>
  text
    .split(',')
    .map((prefix) => prefix.trim().toLowerCase())
    .filter((prefix) => prefix.length > 0);

/** What a table is by the prefix of its name (the longest prefix that matches wins), and its name without it. */
export function vaultKindOf(name: string, prefixes: VaultPrefixes = DEFAULT_PREFIXES): { kind: VaultKind; stem: string } {
  const lower = name.toLowerCase();
  let best: { kind: VaultKind; prefix: string } | null = null;
  for (const kind of VAULT_KINDS) {
    for (const prefix of prefixes[kind]) {
      if (lower.startsWith(prefix) && lower.length > prefix.length && (best === null || prefix.length > best.prefix.length)) best = { kind, prefix };
    }
  }
  return best ? { kind: best.kind, stem: lower.slice(best.prefix.length) } : { kind: 'other', stem: lower };
}

/**
 * What tells each layer apart, lower case: a word is the name of a schema (`stg` matches the schemas `stg`, `stg_crm`
 * and `edw_stg`), a word ending with `_` a prefix of the names of the tables (`pit_`).
 */
export type LayerPatterns = Readonly<Partial<Record<VaultLayer, readonly string[]>>>;

export const DEFAULT_LAYERS: Readonly<Record<Exclude<VaultLayer, 'Other'>, readonly string[]>> = {
  Landing: ['landing', 'land', 'ldg', 'lnd', 'ingest', 'ingestion', 'ldg_', 'lnd_'],
  Staging: ['staging', 'stage', 'stg', 'psa', 'stg_', 'stage_'],
  'Raw Vault': ['raw_vault', 'rawvault', 'rv', 'rdv', 'dv', 'vault', 'data_vault', 'datavault', 'rv_'],
  'Business Vault': ['business_vault', 'businessvault', 'bv', 'bdv', 'bv_'],
  'Information Mart': ['information_mart', 'infomart', 'mart', 'marts', 'datamart', 'data_mart', 'im', 'dm', 'presentation', 'mart_', 'im_', 'dim_', 'fact_', 'fct_'],
  Reference: ['reference', 'ref', 'reference_data', 'ref_'],
};

/** The parameter of the block holding the patterns of each layer. */
const LAYER_KEYS: readonly (readonly [Exclude<VaultLayer, 'Other'>, string])[] = [
  ['Landing', 'landing'],
  ['Staging', 'staging'],
  ['Raw Vault', 'rawVault'],
  ['Business Vault', 'businessVault'],
  ['Information Mart', 'mart'],
  ['Reference', 'reference'],
];

/** How well `schema` is named by `word`: the length of the word when it is the name or one of its parts cut by `_`, 0 otherwise. */
const schemaMatch = (schema: string, word: string): number =>
  schema === word || schema.startsWith(`${word}_`) || schema.endsWith(`_${word}`) || schema.includes(`_${word}_`) ? word.length : 0;

/** The word a project puts in a table name to declare it belongs to the business vault: `hub_biz_order`, `hub_order_biz`. */
export const BUSINESS_MARK = 'biz';

/** Whether the name carries that mark as a word between underscores or at one of its ends. */
export const hasBusinessMark = (name: string): boolean => name.toLowerCase().split('_').includes(BUSINESS_MARK);

/**
 * The layer a table stands in: the one its schema is named after (the longest word that matches wins: `business_vault`
 * rather than `vault`), else the one the prefix of its name tells, else the business vault when its name carries that
 * mark, else the raw vault for every vault table. A table that is none of the vault kinds stands in Other.
 */
export function vaultLayerOf(schema: string | undefined, name: string, kind: VaultKind, layers: LayerPatterns = DEFAULT_LAYERS): VaultLayer {
  const lowerSchema = (schema ?? '').toLowerCase();
  const lowerName = name.toLowerCase();
  let bySchema: { layer: VaultLayer; length: number } | null = null;
  let byName: { layer: VaultLayer; length: number } | null = null;
  for (const [layer, words] of Object.entries(layers) as [VaultLayer, readonly string[]][]) {
    for (const word of words) {
      if (word.endsWith('_')) {
        if (lowerName.startsWith(word) && lowerName.length > word.length && (byName === null || word.length > byName.length)) byName = { layer, length: word.length };
      } else {
        const length = lowerSchema === '' ? 0 : schemaMatch(lowerSchema, word);
        if (length > 0 && (bySchema === null || length > bySchema.length)) bySchema = { layer, length };
      }
    }
  }
  if (hasBusinessMark(lowerName)) return 'Business Vault';
  return bySchema?.layer ?? byName?.layer ?? (kind === 'other' ? 'Other' : 'Raw Vault');
}

export interface DataVault {
  graph: CodeGraph;
  counts: Record<VaultKind, number>;
  clusters: number;
  /** The tables in each layer. */
  layers: Partial<Record<VaultLayer, number>>;
}

/**
 * Tells the hubs, links and satellites of a Data Vault apart by the prefixes of their names, and makes a cluster of
 * each hub and each link with its satellites. A satellite belongs to the hub or the link it refers to the most (the
 * columns of its keys); one that refers to none of them to the hub or the link its name starts with (`sat_customer_x`
 * goes with `hub_customer`). The other tables are in no cluster. Works on the cards of the tables (after `table-cards`).
 *
 * With `layers`, each table is also told the layer of the architecture it stands in (see `vaultLayerOf`); a cluster
 * stays in one layer: a satellite of the business vault on a link of the raw vault is in no cluster.
 */
export function markDataVault(graph: CodeGraph, prefixes: VaultPrefixes = DEFAULT_PREFIXES, layers: LayerPatterns | null = DEFAULT_LAYERS): DataVault {
  const counts: Record<VaultKind, number> = { hub: 0, link: 0, pit: 0, bridge: 0, satellite: 0, other: 0 };
  const layerCounts: Partial<Record<VaultLayer, number>> = {};
  const tables = graph.nodes.filter(isRelation);
  if (tables.length === 0) return { graph, counts, clusters: 0, layers: layerCounts };

  // the parser writes what each table is and where it stands: keep it, and use the prefixes only for an older graph
  const parsedKind = (value: unknown): VaultKind | null => (typeof value === 'string' && ([...VAULT_KINDS, 'other'] as string[]).includes(value) ? (value as VaultKind) : null);
  const parsedLayer = (value: unknown): VaultLayer | null => (typeof value === 'string' && (VAULT_LAYERS as readonly string[]).includes(value) ? (value as VaultLayer) : null);
  const kinds = new Map(
    tables.map((table) => {
      const guessed = vaultKindOf(table.name ?? table.id, prefixes);
      const kind = parsedKind(table.attrs?.[VAULT_ATTRIBUTE]);
      return [table.id, kind === null ? guessed : { kind, stem: guessed.stem }] as const;
    }),
  );
  const nodes = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const schemaOf = (table: CodeNode): string | undefined => (table.parent ? (nodes.get(table.parent)?.name ?? undefined) : undefined);
  const layerOf = new Map(
    layers === null
      ? []
      : tables.map((table) => {
          const parsed = parsedLayer(table.attrs?.[VAULT_LAYER_ATTRIBUTE]);
          return [table.id, parsed ?? vaultLayerOf(schemaOf(table), table.name ?? table.id, kinds.get(table.id)!.kind, layers)] as const;
        }),
  );
  const anchors = tables.filter((table) => {
    const kind = kinds.get(table.id)!.kind;
    return kind === 'hub' || kind === 'link';
  });

  // the references of each satellite to the hubs and the links, weighed by the columns of their keys
  const towards = new Map<string, Map<string, number>>();
  const isAnchor = new Set(anchors.map((anchor) => anchor.id));
  for (const edge of graph.edges) {
    if (edge.kind !== 'references' || kinds.get(edge.source)?.kind !== 'satellite' || !isAnchor.has(edge.target)) continue;
    const weights = towards.get(edge.source) ?? new Map<string, number>();
    weights.set(edge.target, (weights.get(edge.target) ?? 0) + (edge.count ?? 1));
    towards.set(edge.source, weights);
  }
  // the longest stem first: `sat_customer_address` goes with `hub_customer_address` rather than `hub_customer`
  const byStem = [...anchors].sort((a, b) => kinds.get(b.id)!.stem.length - kinds.get(a.id)!.stem.length || a.id.localeCompare(b.id));
  const named = (satellite: CodeNode): string | undefined => {
    const stem = kinds.get(satellite.id)!.stem;
    return byStem.find((anchor) => {
      const own = kinds.get(anchor.id)!.stem;
      return stem === own || stem.startsWith(`${own}_`);
    })?.id;
  };
  const anchorOf = (satellite: CodeNode): string | undefined => {
    const weights = towards.get(satellite.id);
    if (!weights) return named(satellite);
    const byName = named(satellite);
    return [...weights].sort(([a, wa], [b, wb]) => wb - wa || Number(b === byName) - Number(a === byName) || a.localeCompare(b))[0][0];
  };

  // a cluster is named after its hub or link, with its schema when the name is not enough
  const names = new Map<string, number>();
  for (const anchor of anchors) names.set(anchor.name ?? anchor.id, (names.get(anchor.name ?? anchor.id) ?? 0) + 1);
  const clusterName = (anchor: CodeNode): string => {
    const name = anchor.name ?? anchor.id;
    const schema = anchor.parent ? (nodes.get(anchor.parent)?.name ?? anchor.parent) : undefined;
    return (names.get(name) ?? 0) > 1 && schema ? `${name} (${schema})` : name;
  };
  const clusterOf = new Map<string, string>(anchors.map((anchor) => [anchor.id, clusterName(anchor)] as const));
  for (const table of tables) {
    if (kinds.get(table.id)!.kind !== 'satellite') continue;
    const anchor = anchorOf(table);
    // the clusters stand in the boxes of the layers: none reaches over two of them
    if (anchor && layerOf.get(anchor) === layerOf.get(table.id)) clusterOf.set(table.id, clusterOf.get(anchor)!);
  }

  const result = graph.nodes.map((node) => {
    const kind = kinds.get(node.id)?.kind;
    if (kind === undefined) return node;
    counts[kind] += 1;
    const cluster = clusterOf.get(node.id);
    const anchor = kind === 'satellite' ? anchorOf(node) : undefined;
    const layer = layerOf.get(node.id);
    if (layer) layerCounts[layer] = (layerCounts[layer] ?? 0) + 1;
    // a table that is no part of the vault keeps what it is (table, view) on its card
    const stereotype = kind === 'other' ? (node.attrs?.['stereotype'] ?? node.attrs?.['relation'] ?? node.kind) : kind;
    const { cluster: _cluster, clusterName: _name, [VAULT_LAYER_ATTRIBUTE]: _layer, [VAULT_CONFIDENCE_ATTRIBUTE]: _confidence, ...rest } = node.attrs ?? {};
    const confidence = node.attrs?.[VAULT_CONFIDENCE_ATTRIBUTE];
    return {
      ...node,
      attrs: {
        ...rest,
        [VAULT_ATTRIBUTE]: kind,
        stereotype,
        ...(layer === undefined ? {} : { [VAULT_LAYER_ATTRIBUTE]: layer, ...(confidence === undefined ? {} : { [VAULT_CONFIDENCE_ATTRIBUTE]: confidence }) }),
        ...(cluster === undefined ? {} : { cluster, clusterName: cluster }),
        ...(anchor === undefined ? {} : { [VAULT_ANCHOR_ATTRIBUTE]: anchor }),
      },
    };
  });
  return { graph: { ...graph, nodes: result }, counts, clusters: new Set(clusterOf.values()).size, layers: layerCounts };
}

const textParam = (params: Params, key: string, fallback: string): string => {
  const value = params[key];
  return typeof value === 'string' ? value : Array.isArray(value) ? value.join(',') : fallback;
};

const dataVault: BlockDefinition = {
  type: 'data-vault',
  label: 'Data Vault: hubs, links, satellites, point-in-time and bridge tables',
  group: 'cluster',
  description:
    'Uses what the parser wrote on each table, when it wrote one: its part in the vault and its layer. For an older graph ' +
    'without those attributes, tells the hubs, links, point-in-time and bridge tables and satellites apart by the prefixes ' +
    'of their names (comma separated, the longest that matches wins), and the layer by the name of the schema or of the ' +
    'table. Makes a cluster of each hub and each link with its satellites; a satellite goes with the hub or the link it ' +
    'refers to the most, else with the one its name starts with. The other tables are in no cluster. Each layer is a box, ' +
    'and a cluster stays in one.',
  defaults: {
    ...Object.fromEntries(VAULT_KINDS.map((kind) => [kind, DEFAULT_PREFIXES[kind].join(',')])),
    layers: true,
    ...Object.fromEntries(LAYER_KEYS.map(([layer, key]) => [key, DEFAULT_LAYERS[layer].join(',')])),
  },
  fields: [
    ...VAULT_KINDS.map((kind) => ({ key: kind, label: `Prefixes of the ${kind}s`, kind: 'text' as const, placeholder: DEFAULT_PREFIXES[kind].slice(0, 3).join(',') })),
    { key: 'layers', label: 'Layers of the architecture, each in a box', kind: 'boolean' },
    ...LAYER_KEYS.map(([layer, key]) => ({ key, label: `${layer}: schemas, table prefixes (ending with _)`, kind: 'text' as const, placeholder: DEFAULT_LAYERS[layer].slice(0, 3).join(',') })),
  ],
  apply: (graph, params): BlockOutput => {
    const prefixes: VaultPrefixes = {
      hub: prefixList(textParam(params, 'hub', DEFAULT_PREFIXES.hub.join(','))),
      link: prefixList(textParam(params, 'link', DEFAULT_PREFIXES.link.join(','))),
      pit: prefixList(textParam(params, 'pit', DEFAULT_PREFIXES.pit.join(','))),
      bridge: prefixList(textParam(params, 'bridge', DEFAULT_PREFIXES.bridge.join(','))),
      satellite: prefixList(textParam(params, 'satellite', DEFAULT_PREFIXES.satellite.join(','))),
    };
    const layers: LayerPatterns | null =
      params['layers'] === false ? null : Object.fromEntries(LAYER_KEYS.map(([layer, key]) => [layer, prefixList(textParam(params, key, DEFAULT_LAYERS[layer].join(',')))]));
    const { graph: marked, counts, clusters, layers: inLayers } = markDataVault(graph, prefixes, layers);
    const total = VAULT_KINDS.reduce((sum, kind) => sum + counts[kind], 0) + counts.other;
    const layerInfo = Object.entries(inLayers)
      .map(([layer, count]) => `${layer} ${count}`)
      .join(', ');
    const summary = `${VAULT_KINDS.map((kind) => `${counts[kind]} ${kind}${counts[kind] > 1 ? 's' : ''}`).join(', ')}, ${counts.other} other tables; ${clusters} clusters`;
    return { graph: marked, info: total === 0 ? 'no table (not a data model)' : layerInfo ? `${summary}; layers: ${layerInfo}` : summary };
  },
};

export const DATA_VAULT_BLOCKS: readonly BlockDefinition[] = [dataVault];

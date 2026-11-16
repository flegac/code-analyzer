import type { CodeGraph, CodeNode } from '../../graph/code-graph';
import { isRelation } from '../../graph/domain';
import { VAULT_ATTRIBUTE, type VaultKind } from '../../graph/vault';
import type { BlockDefinition, BlockOutput, Params } from '../block';

/** The prefixes of the names of each kind of table, lower case. */
export interface VaultPrefixes {
  hub: readonly string[];
  link: readonly string[];
  satellite: readonly string[];
}

export const DEFAULT_PREFIXES: VaultPrefixes = {
  hub: ['hub_', 'h_'],
  link: ['link_', 'lnk_', 'l_'],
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
  for (const kind of ['hub', 'link', 'satellite'] as const) {
    for (const prefix of prefixes[kind]) {
      if (lower.startsWith(prefix) && lower.length > prefix.length && (best === null || prefix.length > best.prefix.length)) best = { kind, prefix };
    }
  }
  return best ? { kind: best.kind, stem: lower.slice(best.prefix.length) } : { kind: 'other', stem: lower };
}

export interface DataVault {
  graph: CodeGraph;
  counts: Record<VaultKind, number>;
  clusters: number;
}

/**
 * Tells the hubs, links and satellites of a Data Vault apart by the prefixes of their names, and makes a cluster of
 * each hub and each link with its satellites. A satellite belongs to the hub or the link it refers to the most (the
 * columns of its keys); one that refers to none of them to the hub or the link its name starts with (`sat_customer_x`
 * goes with `hub_customer`). The other tables are in no cluster. Works on the cards of the tables (after `table-cards`).
 */
export function markDataVault(graph: CodeGraph, prefixes: VaultPrefixes = DEFAULT_PREFIXES): DataVault {
  const counts: Record<VaultKind, number> = { hub: 0, link: 0, satellite: 0, other: 0 };
  const tables = graph.nodes.filter(isRelation);
  if (tables.length === 0) return { graph, counts, clusters: 0 };

  const kinds = new Map(tables.map((table) => [table.id, vaultKindOf(table.name ?? table.id, prefixes)] as const));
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
  const nodes = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const clusterName = (anchor: CodeNode): string => {
    const name = anchor.name ?? anchor.id;
    const schema = anchor.parent ? (nodes.get(anchor.parent)?.name ?? anchor.parent) : undefined;
    return (names.get(name) ?? 0) > 1 && schema ? `${name} (${schema})` : name;
  };
  const clusterOf = new Map<string, string>(anchors.map((anchor) => [anchor.id, clusterName(anchor)] as const));
  for (const table of tables) {
    if (kinds.get(table.id)!.kind !== 'satellite') continue;
    const anchor = anchorOf(table);
    if (anchor) clusterOf.set(table.id, clusterOf.get(anchor)!);
  }

  const result = graph.nodes.map((node) => {
    const kind = kinds.get(node.id)?.kind;
    if (kind === undefined) return node;
    counts[kind] += 1;
    const cluster = clusterOf.get(node.id);
    // a table that is no part of the vault keeps what it is (table, view) on its card
    const stereotype = kind === 'other' ? (node.attrs?.['stereotype'] ?? node.attrs?.['relation'] ?? node.kind) : kind;
    const { cluster: _cluster, clusterName: _name, ...rest } = node.attrs ?? {};
    return { ...node, attrs: { ...rest, [VAULT_ATTRIBUTE]: kind, stereotype, ...(cluster === undefined ? {} : { cluster, clusterName: cluster }) } };
  });
  return { graph: { ...graph, nodes: result }, counts, clusters: new Set(clusterOf.values()).size };
}

const textParam = (params: Params, key: string, fallback: string): string => {
  const value = params[key];
  return typeof value === 'string' ? value : Array.isArray(value) ? value.join(',') : fallback;
};

const dataVault: BlockDefinition = {
  type: 'data-vault',
  label: 'Data Vault: hubs, links and satellites',
  group: 'cluster',
  description:
    'Tells the hubs, the links and the satellites of a Data Vault apart by the prefixes of their names (comma separated, ' +
    'the longest that matches wins) and makes a cluster of each hub and each link with its satellites. A satellite goes ' +
    'with the hub or the link it refers to the most, else with the one its name starts with. The other tables are in no cluster.',
  defaults: { hub: DEFAULT_PREFIXES.hub.join(','), link: DEFAULT_PREFIXES.link.join(','), satellite: DEFAULT_PREFIXES.satellite.join(',') },
  fields: [
    { key: 'hub', label: 'Prefixes of the hubs', kind: 'text', placeholder: 'hub_,h_' },
    { key: 'link', label: 'Prefixes of the links', kind: 'text', placeholder: 'link_,lnk_,l_' },
    { key: 'satellite', label: 'Prefixes of the satellites', kind: 'text', placeholder: 'sat_,s_' },
  ],
  apply: (graph, params): BlockOutput => {
    const prefixes: VaultPrefixes = {
      hub: prefixList(textParam(params, 'hub', DEFAULT_PREFIXES.hub.join(','))),
      link: prefixList(textParam(params, 'link', DEFAULT_PREFIXES.link.join(','))),
      satellite: prefixList(textParam(params, 'satellite', DEFAULT_PREFIXES.satellite.join(','))),
    };
    const { graph: marked, counts, clusters } = markDataVault(graph, prefixes);
    const total = counts.hub + counts.link + counts.satellite + counts.other;
    return {
      graph: marked,
      info: total === 0 ? 'no table (not a data model)' : `${counts.hub} hubs, ${counts.link} links, ${counts.satellite} satellites, ${counts.other} other tables; ${clusters} clusters`,
    };
  },
};

export const DATA_VAULT_BLOCKS: readonly BlockDefinition[] = [dataVault];

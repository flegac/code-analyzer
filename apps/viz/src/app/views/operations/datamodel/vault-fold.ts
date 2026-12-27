import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { NAME_SEPARATOR, cardSizeInRadii, dataName, sectionRows } from '../../../graph/model/data-class';
import { KEY_TARGETS, decodeKeys, encodeKeys, type TableKey } from '../../../graph/model/table-keys';
import { VAULT_ANCHOR_ATTRIBUTE, VAULT_ATTRIBUTE } from '../../../graph/model/vault';
import { mergeNodes } from '../graph-ops';
import { occupiedBy } from '../blocks/type-cards';

/** The tables a hub/link cluster is built around: the card that stays when the cluster folds. */
const ANCHORS = new Set(['hub', 'link', 'pit', 'bridge']);

/** Satellites keep their name in front of their fields, so a compact card still says where each one comes from. */
const satelliteName = (node: CodeNode): string => String(node.attrs?.['title'] ?? node.name ?? node.id);

const rowsOf = (node: CodeNode): string[] => String(node.attrs?.['dataNames'] ?? '').split(NAME_SEPARATOR).filter((row) => row !== '');
const idsOf = (node: CodeNode): string[] => String(node.attrs?.['dataIds'] ?? '').split(NAME_SEPARATOR).filter((id) => id !== '');

/** A row is a foreign key when it carries the mark written for one, not when its name happens to end in `_hk`. */
const isKeyRow = (row: string, mark: string): boolean => row.startsWith(`${mark} `);

/** Name of the column a card row lists, from its id or from the row itself. */
const columnName = (row: string, id: string): string =>
  dataName(id) || row.replace(/^(PF|PK|FK|fk)\s+/, '').split(/\s/)[0] || '';

/** The clusters that can be shown as one card: those built around a hub, a link, a point-in-time or a bridge table. */
export function foldableVaultClusters(graph: CodeGraph | null): ReadonlySet<string> {
  // a hub or a link alone is just a table card: it has no cluster to close
  const satellites = new Set<string>();
  for (const node of graph?.nodes ?? []) {
    const cluster = node.attrs?.['cluster'];
    if (typeof cluster === 'string' && node.attrs?.[VAULT_ATTRIBUTE] === 'satellite') satellites.add(cluster);
  }
  const keys = new Set<string>();
  for (const node of graph?.nodes ?? []) {
    const cluster = node.attrs?.['cluster'];
    if (typeof cluster === 'string' && satellites.has(cluster) && ANCHORS.has(String(node.attrs?.[VAULT_ATTRIBUTE]))) keys.add(cluster);
  }
  return keys;
}

/**
 * Shows some hub/link clusters as one card: the anchor keeps its own fields and takes those of its satellites, each
 * prefixed by the name of the satellite. The satellites and the links inside the cluster are merged into the anchor;
 * the links that left it now leave that card. The anchor is marked with `foldedCluster` so the view can draw the button
 * that opens the cluster again. Unfolding means giving the view the original graph.
 */
export function foldVaultClusters(graph: CodeGraph, folded: ReadonlySet<string>): CodeGraph {
  if (folded.size === 0) return graph;
  // one anchor per cluster: the hub or the link the satellites are named after
  const possible = foldableVaultClusters(graph);
  const anchorOf = new Map<string, string>();
  for (const node of graph.nodes) {
    const cluster = node.attrs?.['cluster'];
    if (typeof cluster !== 'string' || !folded.has(cluster) || !possible.has(cluster) || anchorOf.has(cluster)) continue;
    if (ANCHORS.has(String(node.attrs?.[VAULT_ATTRIBUTE]))) anchorOf.set(cluster, node.id);
  }
  if (anchorOf.size === 0) return graph;

  const clusterByAnchor = new Map([...anchorOf].map(([cluster, anchor]) => [anchor, cluster] as const));
  const membersOf = new Map<string, CodeNode[]>();
  for (const [cluster, anchor] of anchorOf) membersOf.set(anchor, graph.nodes.filter((node) => node.attrs?.['cluster'] === cluster));
  const targetOf = (node: CodeNode): string => {
    const cluster = node.attrs?.['cluster'];
    return typeof cluster === 'string' ? (anchorOf.get(cluster) ?? node.id) : node.id;
  };
  const mapped = new Map(graph.nodes.map((node) => [node.id, targetOf(node)] as const));
  const merged = mergeNodes(graph, targetOf, (id, members) => members[0] ?? { id, kind: 'table' });

  const nodes = merged.nodes.map((node) => {
    const members = membersOf.get(node.id);
    if (!members) return node;
    const anchor = members.find((member) => member.id === node.id)!;
    const [rows, ids] = [rowsOf(anchor), idsOf(anchor)];
    // the business key of the anchor is already on its card: a satellite repeats it only to point back to it
    const primary = new Set(
      rows.flatMap((row, at) => (isKeyRow(row, 'PK') || isKeyRow(row, 'PF') || isKeyRow(row, 'Pf') ? [columnName(row, ids[at] ?? '').toLowerCase()] : [])),
    );
    const towardsAnchor = new Set<string>();
    for (const member of members)
      for (const key of decodeKeys(String(member.attrs?.[KEY_TARGETS] ?? '')))
        if ((mapped.get(key.target) ?? key.target) === anchor.id) for (const column of key.columns) towardsAnchor.add(column);
    for (const satellite of members) {
      if (satellite.id === anchor.id) continue;
      const prefix = satelliteName(satellite);
      const satelliteRows = rowsOf(satellite);
      const satelliteIds = idsOf(satellite);
      satelliteRows.forEach((row, at) => {
        const id = satelliteIds[at] ?? '';
        const name = columnName(row, id).toLowerCase();
        // neither the key back to the hub/link nor the load timestamp belongs on the card of the anchor
        if (towardsAnchor.has(id) || name === 'load_dts' || primary.has(name)) return;
        ids.push(id);
        rows.push(`${prefix} · ${row}`);
      });
    }
    // the keys the satellites held become keys of the one card, pointing where they pointed before
    const keys = new Map<string, TableKey>();
    for (const member of members)
      for (const key of decodeKeys(String(member.attrs?.[KEY_TARGETS] ?? ''))) {
        const moved = { ...key, target: mapped.get(key.target) ?? key.target };
        if (moved.target === node.id) continue;
        keys.set(`${moved.target}\u0000${moved.columns.join('\u0000')}`, moved);
      }
    const title = String(anchor.attrs?.['title'] ?? anchor.name ?? anchor.id);
    const stereotype = String(anchor.attrs?.['stereotype'] ?? anchor.attrs?.[VAULT_ATTRIBUTE] ?? 'table');
    const widest = Math.max(stereotype.length + 2, ...rows.map((row) => row.length));
    const { width, height } = cardSizeInRadii(widest, [sectionRows(rows.length)], true, title.length);
    const attrs: Record<string, string | number | boolean> = { ...node.attrs };
    delete attrs['cluster'];
    delete attrs['clusterName'];
    delete attrs[VAULT_ANCHOR_ATTRIBUTE];
    return {
      ...node,
      attrs: {
        ...attrs,
        foldedCluster: clusterByAnchor.get(node.id) ?? '',
        dataNames: rows.join(NAME_SEPARATOR),
        dataIds: ids.join(NAME_SEPARATOR),
        members: rows.length,
        cardWidth: +width.toFixed(2),
        cardHeight: +height.toFixed(2),
        occupies: occupiedBy(width, height),
        ...(keys.size > 0 ? { [KEY_TARGETS]: encodeKeys([...keys.values()]) } : {}),
      },
    };
  });
  return { ...merged, nodes };
}

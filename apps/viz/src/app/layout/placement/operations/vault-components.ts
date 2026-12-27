import type { Point } from '../../clusters/operations/cluster-bounds';
import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { VAULT_ANCHOR_ATTRIBUTE, VAULT_ATTRIBUTE, isVaultCoreLayer } from '../../../graph/model/vault';
import type { Placement } from './placement';
import { cardSize } from './place-tables';
import { vaultExtent } from './place-vault';

/** The tables that hold the structure of a vault; the others follow them. */
const STRUCTURAL = new Set(['hub', 'link', 'pit', 'bridge']);

/** The zone of the tables that belong to no component of the structural graph. */
export const LOOSE_ZONE = -1;

const kindOf = (node: CodeNode): string | undefined => {
  const value = node.attrs?.[VAULT_ATTRIBUTE];
  return typeof value === 'string' ? value : undefined;
};

/**
 * The table whose card holds a node: a column is drawn inside its table, so a reference from a column is a reference
 * from that table. Without this, a vault whose references are all column-level would have no link between its tables.
 */
export const cardOfNodes = (graph: CodeGraph): Map<string, string> => {
  const byId = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const owner = new Map<string, string>();
  for (const node of graph.nodes) {
    let at = node;
    const seen = new Set<string>();
    while (at.kind === 'column' && typeof at.parent === 'string' && !seen.has(at.id)) {
      seen.add(at.id);
      const parent = byId.get(at.parent);
      if (!parent) break;
      at = parent;
    }
    owner.set(node.id, at.id);
  }
  return owner;
};

/**
 * The connected components of the hub/link/PIT/bridge graph, ignoring the links of the satellites and of the other
 * tables. A satellite follows the structural table it describes, or the one its cluster is named after; a table bound
 * to none of them stands in the loose zone. Zones are numbered by decreasing size, then by first table, so that the
 * bands are the same from one opening to the next.
 */
export function vaultComponents(graph: CodeGraph): ReadonlyMap<string, number> {
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== undefined && parent.get(root) !== root) root = parent.get(root)!;
    while (parent.get(id) !== undefined && parent.get(id) !== id) {
      const next = parent.get(id)!;
      parent.set(id, root);
      id = next;
    }
    return root;
  };
  const union = (a: string, b: string): void => {
    const [ra, rb] = [find(a), find(b)];
    if (ra !== rb) parent.set(ra, rb);
  };
  const owner = cardOfNodes(graph);
  const byId = new Map(graph.nodes.map((node) => [node.id, node] as const));
  // references from column to column are references from one table's card to another's
  const touched = new Map<string, Map<string, number>>();
  const touch = (from: string, to: string, weight: number): void => {
    const row = touched.get(from) ?? new Map<string, number>();
    row.set(to, (row.get(to) ?? 0) + weight);
    touched.set(from, row);
  };
  for (const edge of graph.edges) {
    const [from, to] = [owner.get(edge.source)!, owner.get(edge.target)!];
    if (from === to) continue;
    const weight = edge.count ?? 1;
    touch(from, to, weight);
    touch(to, from, weight);
  }

  for (const node of graph.nodes) if (STRUCTURAL.has(kindOf(node) ?? '')) parent.set(node.id, node.id);
  for (const [from, row] of touched) if (parent.has(from)) for (const to of row.keys()) if (parent.has(to)) union(from, to);

  const roots = [...new Set([...parent.keys()].map(find))].sort((a, b) => {
    const size = (root: string) => [...parent.keys()].filter((id) => find(id) === root).length;
    return size(b) - size(a) || a.localeCompare(b);
  });
  const index = new Map(roots.map((root, at) => [root, at] as const));
  const zones = new Map<string, number>();
  for (const id of parent.keys()) zones.set(id, index.get(find(id))!);

  // a satellite follows the structural table it describes; the other tables follow the tables they reference most,
  // even when that table is itself one of them: sweep until the choices settle
  const cards = [...new Set(owner.values())];
  for (let pass = 0; pass < cards.length; pass++) {
    let moved = false;
    for (const card of cards) {
      if (zones.has(card)) continue;
      const anchor = byId.get(card)?.attrs?.[VAULT_ANCHOR_ATTRIBUTE];
      if (typeof anchor === 'string' && zones.has(anchor)) {
        zones.set(card, zones.get(anchor)!);
        moved = true;
        continue;
      }
      const counts = new Map<number, number>();
      for (const [other, weight] of touched.get(card) ?? []) {
        const zone = zones.get(other);
        if (zone !== undefined) counts.set(zone, (counts.get(zone) ?? 0) + weight);
      }
      const best = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
      if (best !== undefined) {
        zones.set(card, best[0]);
        moved = true;
      }
    }
    if (!moved) break;
  }
  for (const card of cards) if (!zones.has(card)) zones.set(card, LOOSE_ZONE);
  // a column follows the table that holds it
  for (const node of graph.nodes) zones.set(node.id, zones.get(owner.get(node.id)!)!);
  return zones;
}

/** One layer of a vault, as worked out before the component bands are applied. */
export interface BandedLayer {
  nodes: readonly CodeNode[];
  placement: Placement;
  min: Point;
  max: Point;
}

/** Orders zones as the bands stand: by number, the loose zone last. */
const byZoneOrder = (a: number, b: number): number => (a === LOOSE_ZONE ? Infinity : a) - (b === LOOSE_ZONE ? Infinity : b);

/** The nodes in the zone each belongs to. */
export const nodesByZone = (nodes: readonly CodeNode[], zoneOf: ReadonlyMap<string, number>): Map<number, CodeNode[]> => {
  const byZone = new Map<number, CodeNode[]>();
  for (const node of nodes) {
    const zone = zoneOf.get(node.id) ?? LOOSE_ZONE;
    const members = byZone.get(zone);
    if (members) members.push(node);
    else byZone.set(zone, [node]);
  }
  return byZone;
};

/** Puts the cards of a layer at `positions`, and measures the box that holds them again. */
function setPositions(layer: BandedLayer, positions: Map<string, Point>, unit: number, attribute: string): void {
  layer.placement = { ...layer.placement, positions, positionOf: (id) => positions.get(id) };
  if (layer.nodes.length > 0) {
    const extent = vaultExtent(layer.nodes, positions, unit, attribute);
    layer.min = extent.min;
    layer.max = extent.max;
  }
}

/**
 * Stacks the zones of a layer one over the other with only `room` between their boxes, in the order of the bands. The
 * layer stands in a box of its own, so its zones need not share the heights of the bands: keeping them there would
 * stretch its box over the whole stack of bands for a few shallow rows.
 */
export function stackZones(layer: BandedLayer, zoneOf: ReadonlyMap<string, number>, unit: number, attribute: string, room: number): void {
  const zones = [...nodesByZone(layer.nodes, zoneOf)].sort((a, b) => byZoneOrder(a[0], b[0]));
  const positions = new Map(layer.placement.positions);
  let cursor = 0;
  for (const [, nodes] of zones) {
    const { min, max } = vaultExtent(nodes, layer.placement.positions, unit, attribute);
    if (!Number.isFinite(min.y)) continue;
    const shift = cursor - min.y;
    for (const node of nodes) {
      const at = positions.get(node.id);
      if (at) positions.set(node.id, { ...at, y: at.y + shift });
    }
    cursor += max.y - min.y + room;
  }
  setPositions(layer, positions, unit, attribute);
}

/**
 * Moves each component into its own horizontal band, the same band in every layer, so that a component reads as a strip
 * crossing the layers. Cards of one component keep their places relatively to one another: the whole component moves.
 * Returns the total height of the bands, gaps between them included.
 */
export function bandVaultLayers(layers: readonly BandedLayer[], zoneOf: ReadonlyMap<string, number>, unit: number, attribute: string, room: number): number {
  if (layers.length === 0) return 0;
  const spans = new Map<number, { min: number; max: number }>();
  for (const layer of layers) {
    for (const [zone, nodes] of nodesByZone(layer.nodes, zoneOf)) {
      // the extent holds the title band over each cluster box, which the cards alone do not
      const { min, max } = vaultExtent(nodes, layer.placement.positions, unit, attribute);
      if (!Number.isFinite(min.y)) continue;
      const span = spans.get(zone) ?? { min: Infinity, max: -Infinity };
      span.min = Math.min(span.min, min.y);
      span.max = Math.max(span.max, max.y);
      spans.set(zone, span);
    }
  }
  const ordered = [...spans.keys()].sort(byZoneOrder);
  const centres = new Map<number, number>();
  let cursor = 0;
  for (const zone of ordered) {
    const span = spans.get(zone)!;
    const height = span.max - span.min;
    centres.set(zone, cursor + height / 2 - (span.min + span.max) / 2);
    cursor += height + room;
  }
  for (const layer of layers) {
    const positions = new Map<string, Point>();
    for (const node of layer.nodes) {
      const at = layer.placement.positionOf(node.id);
      if (!at) continue;
      const zone = zoneOf.get(node.id) ?? LOOSE_ZONE;
      positions.set(node.id, { x: at.x, y: at.y + centres.get(zone)!, z: at.z });
    }
    setPositions(layer, positions, unit, attribute);
  }
  return cursor - room;
}

interface BandGroup {
  id: string;
  /** The layer and the component it stands in: the groups of a band are set one after the other. */
  band: string;
  cards: string[];
  /** Where its links to the vault want it, and how much they weigh. */
  target: number;
  weight: number;
}

/**
 * Sets the tables of the layers around the vault — Staging, the Mart, Landing, Reference — in the order of the vault
 * tables they link to, so that their links run as parallel strokes across the band instead of crossing. The core
 * layers are left alone. Only the heights already used in a band are handed out again: the cards keep their room,
 * their x, and the band they belong to; their order within it is all that changes.
 */
export function orderVaultBands(
  graph: CodeGraph,
  positions: Map<string, Point>,
  projectOf: ReadonlyMap<string, string>,
  zones: ReadonlyMap<string, number>,
  /** The layers left as they are: the annex stands in a row of its own, its cards cannot be set against the flow layers. */
  skip: ReadonlySet<string>,
  unit: number,
  room: number,
): void {
  const owner = cardOfNodes(graph);
  const byCard = new Map<string, string>();
  const groups = new Map<string, BandGroup>();
  for (const node of graph.nodes) {
    const project = projectOf.get(node.id);
    const zone = zones.get(node.id);
    if (!positions.has(node.id) || project === undefined || zone === undefined) continue;
    if (skip.has(project) || isVaultCoreLayer(project)) continue;
    const cluster = node.attrs?.['cluster'];
    const group = typeof cluster === 'string' ? cluster : node.id;
    const band = `${project}\u0000${zone}`;
    const id = `${band}\u0000${group}`;
    const entry = groups.get(id) ?? { id, band, cards: [], target: 0, weight: 0 };
    entry.cards.push(node.id);
    groups.set(id, entry);
    byCard.set(node.id, id);
  }
  if (groups.size === 0) return;

  // references run from column to column: resolve them to the tables drawn as cards. Only a link from a peripheral
  // table to one in the heart of the vault sets its order; a link between tables of the same kind leaves it be.
  for (const edge of graph.edges) {
    const [source, target] = [owner.get(edge.source)!, owner.get(edge.target)!];
    if (source === target || zones.get(source) !== zones.get(target)) continue;
    const from = projectOf.get(source);
    const to = projectOf.get(target);
    const weight = edge.count ?? 1;
    for (const [side, other] of [[byCard.get(source), to], [byCard.get(target), from]] as const) {
      if (side === undefined || other === undefined || !isVaultCoreLayer(other)) continue;
      const at = positions.get(side === byCard.get(source) ? target : source);
      if (!at) continue;
      const entry = groups.get(side)!;
      entry.target += at.y * weight;
      entry.weight += weight;
    }
  }

  // each band of each peripheral layer is set again from its top, the groups one after the other in the order of their
  // links, each as high as its own cards: nothing is left of the room the old order needed
  const bands = new Map<string, BandGroup[]>();
  for (const group of groups.values()) {
    const key = group.band;
    bands.set(key, [...(bands.get(key) ?? []), group]);
  }
  const byId = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const reach = (group: BandGroup): { min: number; max: number } => {
    let [min, max] = [Infinity, -Infinity];
    for (const id of group.cards) {
      const half = cardSize(byId.get(id)!, unit).height / 2;
      min = Math.min(min, positions.get(id)!.y - half);
      max = Math.max(max, positions.get(id)!.y + half);
    }
    return { min, max };
  };
  for (const entries of bands.values()) {
    entries.sort((a, b) =>
      (a.weight > 0 ? a.target / a.weight : positions.get(a.cards[0])!.y) - (b.weight > 0 ? b.target / b.weight : positions.get(b.cards[0])!.y) ||
      a.id.localeCompare(b.id),
    );
    const reaches = new Map(entries.map((entry) => [entry, reach(entry)] as const));
    let cursor = Math.min(...[...reaches.values()].map((span) => span.min));
    for (const entry of entries) {
      const { min, max } = reaches.get(entry)!;
      for (const id of entry.cards) positions.set(id, { ...positions.get(id)!, y: positions.get(id)!.y + cursor - min });
      cursor += max - min + room;
    }
  }
}

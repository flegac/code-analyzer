import dagre from '@dagrejs/dagre';

import type { Point } from '../cluster/cluster-bounds';
import type { CodeGraph, CodeNode } from '../graph/code-graph';
import { CARD_LINE_IN_RADII } from '../graph/data-class';
import type { Placement, PlacementOptions } from './placement';

/** Room between two cards of a layer, and between two layers side by side, in node radii (times the node spacing). */
const CARD_GAP = 2;
const LAYER_GAP = 5;

/** The size in the scene of the card a table is drawn as. */
export function cardSize(node: CodeNode, unit: number): { width: number; height: number } {
  const side = (key: 'cardWidth' | 'cardHeight') => Number(node.attrs?.[key] ?? Number(node.attrs?.['occupies'] ?? 1) * CARD_LINE_IN_RADII);
  return { width: side('cardWidth') * unit, height: side('cardHeight') * unit };
}

/** The box the cards take, around their middles. */
export function cardsExtent(nodes: readonly CodeNode[], positions: ReadonlyMap<string, Point>, unit: number): { min: Point; max: Point } {
  const min = { x: Infinity, y: Infinity, z: 0 };
  const max = { x: -Infinity, y: -Infinity, z: 0 };
  for (const node of nodes) {
    const at = positions.get(node.id);
    if (!at) continue;
    const { width, height } = cardSize(node, unit);
    min.x = Math.min(min.x, at.x - width / 2);
    max.x = Math.max(max.x, at.x + width / 2);
    min.y = Math.min(min.y, at.y - height / 2);
    max.y = Math.max(max.y, at.y + height / 2);
  }
  return Number.isFinite(min.x) ? { min, max } : { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
}

/** The cards bound to no other, in rows under the rest: in a layer of their own, they would make one endless row. */
function gridUnder(loose: readonly CodeNode[], top: number, left: number, gap: number, unit: number, positions: Map<string, Point>): void {
  const columns = Math.ceil(Math.sqrt(loose.length));
  let y = top;
  for (let start = 0; start < loose.length; start += columns) {
    const row = loose.slice(start, start + columns);
    const height = Math.max(...row.map((node) => cardSize(node, unit).height));
    let x = left;
    for (const node of row) {
      const { width } = cardSize(node, unit);
      positions.set(node.id, { x: x + width / 2, y: y - height / 2, z: 0 });
      x += width + gap;
    }
    y -= height + gap;
  }
}

/**
 * Pushes whole clusters apart until the rectangles enclosing their cards, card sizes included, no longer intersect.
 * The nodes of no cluster are left where they are: only the regions of two distinct clusters have to be disjoint.
 */
export function separateClusterBoxes(
  nodes: readonly CodeNode[],
  positions: ReadonlyMap<string, Point>,
  unit: number,
  attribute: string,
  gap: number,
  /** Room over the cards that each rectangle also takes (the band of a title). */
  above = 0,
): Map<string, Point> {
  const result = new Map(positions);
  const groups = new Map<string, CodeNode[]>();
  for (const node of nodes) {
    const cluster = node.attrs?.[attribute];
    if (typeof cluster !== 'string') continue;
    groups.set(cluster, [...(groups.get(cluster) ?? []), node]);
  }
  const boxes = [...groups].map(([, members]) => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of members) {
      const at = result.get(node.id);
      if (!at) continue;
      const { width, height } = cardSize(node, unit);
      minX = Math.min(minX, at.x - width / 2);
      maxX = Math.max(maxX, at.x + width / 2);
      minY = Math.min(minY, at.y - height / 2);
      maxY = Math.max(maxY, at.y + height / 2);
    }
    maxY += above;
    return { members, minX, minY, maxX, maxY, size: maxX - minX + maxY - minY };
  });
  for (let round = 0; round < 5000; round++) {
    let moved = false;
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i], boxes[j]];
        const overX = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) + gap;
        const overY = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY) + gap;
        if (overX <= 0 || overY <= 0) continue;
        moved = true;
        const total = a.size + b.size || 1;
        const moveA = b.size / total;
        const moveB = a.size / total;
        if (overX <= overY) {
          const push = overX * 1.0001;
          const toRight = a.minX + a.maxX < b.minX + b.maxX;
          const dxA = (toRight ? -push : push) * moveA;
          const dxB = (toRight ? push : -push) * moveB;
          a.minX += dxA; a.maxX += dxA; b.minX += dxB; b.maxX += dxB;
          for (const node of a.members) shift(result, node.id, dxA, 0);
          for (const node of b.members) shift(result, node.id, dxB, 0);
        } else {
          const push = overY * 1.0001;
          const upwards = a.minY + a.maxY < b.minY + b.maxY;
          const dyA = (upwards ? -push : push) * moveA;
          const dyB = (upwards ? push : -push) * moveB;
          a.minY += dyA; a.maxY += dyA; b.minY += dyB; b.maxY += dyB;
          for (const node of a.members) shift(result, node.id, 0, dyA);
          for (const node of b.members) shift(result, node.id, 0, dyB);
        }
      }
    if (!moved) return result;
  }
  return result;
}

function shift(positions: Map<string, Point>, id: string, dx: number, dy: number): void {
  const at = positions.get(id);
  if (at) positions.set(id, { x: at.x + dx, y: at.y + dy, z: at.z });
}

/**
 * Room kept between the cards of a cluster and the rectangle drawn round it, in node radii. The layout packs the
 * rectangles with this margin in them, so that what is drawn never overlaps another cluster.
 */
export const CLUSTER_BOX_MARGIN = 0.3;

/** The band over the cards of a cluster of a Data Vault, which holds its title like the caption of a project block, and the height of the text in it, in node radii. */
export const CLUSTER_BAND = 2.6;
export const CLUSTER_LINE = 1.5;

interface ClusterRect {
  id: string;
  /** The cards in the order of the cells of the grid, row by row. */
  nodes: readonly CodeNode[];
  columns: number;
  /** The room left between two cards of the cluster: the channels the links run through. */
  gap: number;
  /** The width of each column and the height of each row: the size of the biggest card. */
  columnWidths: readonly number[];
  rowHeights: readonly number[];
  width: number;
  height: number;
}

/** The number of columns whose grid (every cell as big as the biggest card) is the nearest to a square, the smaller of those when several are as near. */
function gridColumns(nodes: readonly CodeNode[], unit: number, gap: number): number {
  const sizes = nodes.map((node) => cardSize(node, unit));
  const cellWidth = Math.max(...sizes.map((size) => size.width)) + gap;
  const cellHeight = Math.max(...sizes.map((size) => size.height)) + gap;
  let best = { columns: 1, squareness: Infinity, area: Infinity };
  for (let columns = 1; columns <= nodes.length; columns++) {
    const width = columns * cellWidth - gap;
    const height = Math.ceil(nodes.length / columns) * cellHeight - gap;
    const [squareness, area] = [Math.max(width / height, height / width), width * height];
    if (squareness < best.squareness - 1e-9 || (Math.abs(squareness - best.squareness) <= 1e-9 && area < best.area)) best = { columns, squareness, area };
  }
  return best.columns;
}

/** The grid of a cluster, its cards in the order given: a regular grid, every cell as big as the biggest card. */
function fitGrid(id: string, ordered: readonly CodeNode[], columns: number, unit: number, gap: number): ClusterRect {
  const rows = Math.ceil(ordered.length / columns);
  const sizes = ordered.map((node) => cardSize(node, unit));
  const cell = { width: Math.max(...sizes.map((size) => size.width)), height: Math.max(...sizes.map((size) => size.height)) };
  return {
    id,
    nodes: ordered,
    columns,
    gap,
    columnWidths: Array.from({ length: columns }, () => cell.width),
    rowHeights: Array.from({ length: rows }, () => cell.height),
    width: columns * cell.width + (columns - 1) * gap,
    height: rows * cell.height + (rows - 1) * gap,
  };
}

export interface Zone {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Packs the rectangles of the clusters close together, none touching another (`gap` apart), with no grid to line them
 * up: the biggest first, each at the corner of a rectangle already set down where the region holding them all stays
 * the smallest, then the squarest. Zones are given from the top left corner of the region, y going down.
 */
export function packZones(rects: readonly { id: string; width: number; height: number }[], gap: number): Map<string, Zone> {
  const sorted = [...rects].sort((a, b) => b.width * b.height - a.width * a.height || b.height - a.height || a.id.localeCompare(b.id));
  const placed: Zone[] = [];
  const zones = new Map<string, Zone>();
  let [regionWidth, regionHeight] = [0, 0];
  for (const rect of sorted) {
    const xs = new Set([0, ...placed.flatMap((zone) => [zone.x, zone.x + zone.width + gap])]);
    const ys = new Set([0, ...placed.flatMap((zone) => [zone.y, zone.y + zone.height + gap])]);
    let best: { zone: Zone; area: number; side: number } | null = null;
    for (const x of xs)
      for (const y of ys) {
        const free = placed.every((other) => x + rect.width + gap <= other.x + 1e-9 || other.x + other.width + gap <= x + 1e-9 || y + rect.height + gap <= other.y + 1e-9 || other.y + other.height + gap <= y + 1e-9);
        if (!free) continue;
        const [width, height] = [Math.max(regionWidth, x + rect.width), Math.max(regionHeight, y + rect.height)];
        const [area, side] = [width * height, Math.max(width, height)];
        if (best === null || area < best.area - 1e-9 || (Math.abs(area - best.area) <= 1e-9 && (side < best.side - 1e-9 || (Math.abs(side - best.side) <= 1e-9 && (y < best.zone.y || (y === best.zone.y && x < best.zone.x))))))
          best = { zone: { x, y, width: rect.width, height: rect.height }, area, side };
      }
    const zone = best!.zone;
    placed.push(zone);
    zones.set(rect.id, zone);
    regionWidth = Math.max(regionWidth, zone.x + zone.width);
    regionHeight = Math.max(regionHeight, zone.y + zone.height);
  }
  return zones;
}

/** Room between the cards of a cluster for its links to run through, like the tracks between the parts of a circuit: a bare minimum, in node radii, and what each link of the busiest card adds. */
const CHANNEL_BASE = 4;
const CHANNEL_PER_LINK = 0.6;
/** Links of a card beyond which the channels stop widening. */
const CHANNEL_MAX_LINKS = 8;

/** The links between the cards of a cluster, one entry for each pair, with how many join them. */
function linksWithin(nodes: readonly CodeNode[], edges: readonly CodeGraph['edges'][number][]): Map<string, Map<string, number>> {
  const ids = new Set(nodes.map((node) => node.id));
  const weights = new Map<string, Map<string, number>>();
  const add = (from: string, to: string, weight: number): void => {
    const row = weights.get(from) ?? new Map<string, number>();
    row.set(to, (row.get(to) ?? 0) + weight);
    weights.set(from, row);
  };
  for (const edge of edges) {
    if (edge.source === edge.target || !ids.has(edge.source) || !ids.has(edge.target)) continue;
    add(edge.source, edge.target, edge.count ?? 1);
    add(edge.target, edge.source, edge.count ?? 1);
  }
  return weights;
}

/** The cards of a cluster in the cells of its grid, row by row, those that are linked as near one another as can be found: the links are short, and few of them need to cross. */
export function orderInGrid(nodes: readonly CodeNode[], weights: ReadonlyMap<string, ReadonlyMap<string, number>>, columns: number): CodeNode[] {
  const degree = (node: CodeNode): number => [...(weights.get(node.id)?.values() ?? [])].reduce((sum, weight) => sum + weight, 0);
  const byId = new Map(nodes.map((node) => [node.id, node] as const));
  // a first order: each card next to the ones it is most linked to among those already set down
  const pending = new Set(nodes.map((node) => node.id));
  const order: CodeNode[] = [];
  const pull = new Map<string, number>();
  while (pending.size > 0) {
    const next = [...pending].map((id) => byId.get(id)!).sort((a, b) => (pull.get(b.id) ?? 0) - (pull.get(a.id) ?? 0) || degree(b) - degree(a) || a.id.localeCompare(b.id))[0];
    pending.delete(next.id);
    order.push(next);
    for (const [id, weight] of weights.get(next.id) ?? []) if (pending.has(id)) pull.set(id, (pull.get(id) ?? 0) + weight);
  }
  if (nodes.length < 3 || columns < 2) return order;
  // then pairs of cards swapped while it makes the links shorter (counted along the rows and the columns, as they run)
  const cell = new Map(order.map((node, index) => [node.id, index] as const));
  const distance = (a: number, b: number): number => Math.abs((a % columns) - (b % columns)) + Math.abs(Math.floor(a / columns) - Math.floor(b / columns));
  const costOf = (node: CodeNode, at: number, other?: { id: string; at: number }): number => {
    let total = 0;
    for (const [id, weight] of weights.get(node.id) ?? []) total += weight * distance(at, other && id === other.id ? other.at : cell.get(id)!);
    return total;
  };
  let work = 4e6;
  for (let pass = 0; pass < 30; pass++) {
    let improved = false;
    for (let i = 0; i < order.length && work > 0; i++)
      for (let j = i + 1; j < order.length; j++) {
        work -= 1 + (weights.get(order[i].id)?.size ?? 0) + (weights.get(order[j].id)?.size ?? 0);
        const [a, b] = [order[i], order[j]];
        const [ia, ib] = [cell.get(a.id)!, cell.get(b.id)!];
        const before = costOf(a, ia) + costOf(b, ib);
        const after = costOf(a, ib, { id: b.id, at: ia }) + costOf(b, ia, { id: a.id, at: ib });
        if (after < before - 1e-9) {
          [order[i], order[j]] = [b, a];
          cell.set(a.id, ib);
          cell.set(b.id, ia);
          improved = true;
        }
      }
    if (!improved || work <= 0) break;
  }
  return order;
}

/** The room a cluster leaves between its cards: wide enough for the links of its busiest card to run side by side. */
function channelGap(nodes: readonly CodeNode[], weights: ReadonlyMap<string, ReadonlyMap<string, number>>, unit: number, spacing: number): number {
  const busiest = Math.max(0, ...nodes.map((node) => weights.get(node.id)?.size ?? 0));
  return (CHANNEL_BASE + CHANNEL_PER_LINK * Math.min(busiest, CHANNEL_MAX_LINKS)) * spacing * unit;
}

/**
 * The data model in a plane, each cluster in a regular rectangle, the rectangles packed close together without overlap. Unlike
 * the dagre layers, the shape of a cluster is whichever grid reads best, not a chain following its links.
 */
export function placeClusterGrid(graph: CodeGraph, options: Pick<PlacementOptions, 'unit' | 'spacing' | 'gap' | 'groupAttribute'>): Placement {
  const { unit } = options;
  const spacing = options.spacing ?? 1;
  const edges = graph.edges.filter((edge) => edge.kind === 'references' || edge.kind === 'type_of');
  const attribute = options.groupAttribute ?? 'cluster';
  const groups = new Map<string, CodeNode[]>();
  const loose: CodeNode[] = [];
  for (const node of graph.nodes) {
    const cluster = node.attrs?.[attribute];
    if (typeof cluster === 'string') groups.set(cluster, [...(groups.get(cluster) ?? []), node]);
    else loose.push(node);
  }
  // the cards are spread out as the links of the cluster need: they run between them, as the tracks of a circuit between its parts
  const rectOf = (id: string, nodes: readonly CodeNode[]): ClusterRect => {
    const weights = linksWithin(nodes, edges);
    const gap = channelGap(nodes, weights, unit, spacing);
    const columns = gridColumns(nodes, unit, gap);
    return fitGrid(id, orderInGrid(nodes, weights, columns), columns, unit, gap);
  };
  const rects = [...groups].map(([id, nodes]) => rectOf(id, nodes));
  if (loose.length > 0) rects.push(rectOf('loose', loose));
  // each cluster is drawn alone, as small as its cards and links allow, then the clusters are set against one another:
  // the zones hold the rectangle drawn round each, margin included, and are kept apart, so that the rectangles never overlap
  const margin = CLUSTER_BOX_MARGIN * unit;
  const zones = packZones(
    rects.map((rect) => ({ id: rect.id, width: rect.width + 2 * margin, height: rect.height + 2 * margin })),
    Math.max(options.gap, CHANNEL_BASE * spacing * unit),
  );
  const positions = new Map<string, Point>();
  for (const rect of rects) {
    const zone = zones.get(rect.id)!;
    const { nodes, columns, gap, columnWidths, rowHeights } = rect;
    const columnLeft = columnWidths.map((_, column) => columnWidths.slice(0, column).reduce((sum, width) => sum + width, 0) + column * gap);
    const rowTop = rowHeights.map((_, row) => rowHeights.slice(0, row).reduce((sum, height) => sum + height, 0) + row * gap);
    nodes.forEach((node, index) => {
      const [column, row] = [index % columns, Math.floor(index / columns)];
      positions.set(node.id, { x: zone.x + margin + columnLeft[column] + columnWidths[column] / 2, y: -(zone.y + margin + rowTop[row] + rowHeights[row] / 2), z: 0 });
    });
  }
  return {
    kind: 'whole',
    systems: [],
    solarClusters: [],
    blocks: [],
    languageBoxes: [],
    positions,
    systemOf: () => undefined,
    blockOf: () => undefined,
    positionOf: (id) => positions.get(id),
  };
}

/**
 * The tables of a data model in a plane, in layers side by side: a table stands left of the tables it refers to, so
 * that every reference leaves its card by the side of the row of its key, on the way to the table it leads to, and
 * reaches that table by its side; none turns back over its card. Each card takes the room of its own size.
 */
export function placeTables(graph: CodeGraph, options: Pick<PlacementOptions, 'unit' | 'spacing'>): Placement {
  const { unit } = options;
  const spacing = options.spacing ?? 1;
  const ids = new Set(graph.nodes.map((node) => node.id));
  // a foreign key or a field typed with another type: the data model of a database and the data types of code alike
  const edges = graph.edges.filter((edge) => (edge.kind === 'references' || edge.kind === 'type_of') && edge.source !== edge.target && ids.has(edge.source) && ids.has(edge.target));
  const bound = new Set(edges.flatMap((edge) => [edge.source, edge.target]));

  const layered = new dagre.graphlib.Graph();
  layered.setGraph({ rankdir: 'LR', nodesep: CARD_GAP * spacing * unit, ranksep: LAYER_GAP * spacing * unit });
  layered.setDefaultEdgeLabel(() => ({}));
  for (const node of graph.nodes) if (bound.has(node.id)) layered.setNode(node.id, cardSize(node, unit));
  for (const edge of edges) layered.setEdge(edge.source, edge.target, { weight: edge.count ?? 1 });
  dagre.layout(layered);

  const positions = new Map<string, Point>();
  // dagre counts y downwards
  for (const id of layered.nodes()) {
    const { x = 0, y = 0 } = layered.node(id);
    positions.set(id, { x, y: -y, z: 0 });
  }
  const loose = graph.nodes.filter((node) => !bound.has(node.id));
  if (loose.length > 0) {
    const above = cardsExtent(graph.nodes, positions, unit);
    const gap = CARD_GAP * spacing * unit;
    gridUnder(loose, positions.size > 0 ? above.min.y - LAYER_GAP * spacing * unit : 0, positions.size > 0 ? above.min.x : 0, gap, unit, positions);
  }

  return {
    kind: 'whole',
    systems: [],
    solarClusters: [],
    blocks: [],
    languageBoxes: [],
    positions,
    systemOf: () => undefined,
    blockOf: () => undefined,
    positionOf: (id) => positions.get(id),
  };
}

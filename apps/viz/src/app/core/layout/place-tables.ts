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

interface ClusterRect {
  id: string;
  nodes: readonly CodeNode[];
  /** The biggest card of the cluster, single space between cards included. */
  cellWidth: number;
  cellHeight: number;
  width: number;
  height: number;
}

/** The shape a cluster needs when it is laid out as a regular, nearly square grid. */
function gridRect(id: string, nodes: readonly CodeNode[], unit: number, gap: number): ClusterRect {
  const sizes = nodes.map((node) => cardSize(node, unit));
  const cellWidth = Math.max(...sizes.map((size) => size.width)) + gap;
  const cellHeight = Math.max(...sizes.map((size) => size.height)) + gap;
  // try every number of columns and keep the grid whose rectangle is closest to a square
  let columns = 1;
  let squareness = Infinity;
  for (let candidate = 1; candidate <= nodes.length; candidate++) {
    const width = candidate * cellWidth - gap;
    const height = Math.ceil(nodes.length / candidate) * cellHeight - gap;
    const score = Math.max(width / height, height / width);
    if (score < squareness) {
      squareness = score;
      columns = candidate;
    }
  }
  return {
    id,
    nodes,
    cellWidth,
    cellHeight,
    width: columns * cellWidth - gap,
    height: Math.ceil(nodes.length / columns) * cellHeight - gap,
  };
}

interface Zone {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Gives each cluster its own cell of a grid. Each column is as wide as its widest cluster and each row as tall as its
 * tallest, so the zones fit their cards closely, do not touch, and together make a region as square as the count allows.
 */
function tileZones(rects: readonly ClusterRect[], gap: number): Map<string, Zone> {
  const sorted = [...rects].sort((a, b) => b.width * b.height - a.width * a.height || a.id.localeCompare(b.id));
  // a square grid of cells: as many columns as rows, give or take one
  const columns = Math.max(1, Math.round(Math.sqrt(sorted.length)));
  const rows = Math.ceil(sorted.length / columns);
  const columnWidths = Array.from({ length: columns }, (_, column) =>
    Math.max(...sorted.filter((_, index) => index % columns === column).map((rect) => rect.width), 1) + gap,
  );
  const rowHeights = Array.from({ length: rows }, (_, row) =>
    Math.max(...sorted.filter((_, index) => Math.floor(index / columns) === row).map((rect) => rect.height), 1) + gap,
  );
  const columnX = columnWidths.map((_, index) => columnWidths.slice(0, index).reduce((sum, width) => sum + width, 0));
  const rowY = rowHeights.map((_, index) => rowHeights.slice(0, index).reduce((sum, height) => sum + height, 0));
  const zones = new Map<string, Zone>();
  sorted.forEach((rect, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    zones.set(rect.id, { x: columnX[column], y: rowY[row], width: columnWidths[column] - gap, height: rowHeights[row] - gap });
  });
  return zones;
}

/**
 * The data model in a plane, each cluster in a regular rectangle sitting in its own zone of a square region. Unlike
 * the dagre layers, the shape of a cluster is whichever grid reads best, not a chain following its links.
 */
export function placeClusterGrid(graph: CodeGraph, options: Pick<PlacementOptions, 'unit' | 'spacing' | 'gap' | 'groupAttribute'>): Placement {
  const { unit } = options;
  const gap = CARD_GAP * (options.spacing ?? 1) * unit;
  const attribute = options.groupAttribute ?? 'cluster';
  const groups = new Map<string, CodeNode[]>();
  const loose: CodeNode[] = [];
  for (const node of graph.nodes) {
    const cluster = node.attrs?.[attribute];
    if (typeof cluster === 'string') groups.set(cluster, [...(groups.get(cluster) ?? []), node]);
    else loose.push(node);
  }
  const rects = [...groups].map(([id, nodes]) => gridRect(id, nodes, unit, gap));
  if (loose.length > 0) rects.push(gridRect('loose', loose, unit, gap));
  const zones = tileZones(rects, Math.max(options.gap, gap));
  const positions = new Map<string, Point>();
  for (const rect of rects) {
    const zone = zones.get(rect.id)!;
    // the cluster's own regular grid, centred in its cell
    const { nodes, cellWidth, cellHeight } = rect;
    const columns = Math.max(1, Math.round(rect.width / cellWidth));
    const rows = Math.ceil(nodes.length / columns);
    const left = zone.x + (zone.width - (columns * cellWidth - gap)) / 2;
    const top = zone.y + (zone.height - (rows * cellHeight - gap)) / 2;
    nodes.forEach((node, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      positions.set(node.id, { x: left + column * cellWidth + cellWidth / 2 - gap / 2, y: -(top + row * cellHeight + cellHeight / 2 - gap / 2), z: 0 });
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

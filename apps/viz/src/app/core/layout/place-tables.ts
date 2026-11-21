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
  width: number;
  height: number;
  /** Where each card stands from the middle of the rectangle. */
  offsets: Map<string, Point>;
}

/** The cards of one cluster in a regular, nearly square grid. */
function gridRect(id: string, nodes: readonly CodeNode[], unit: number, gap: number): ClusterRect {
  const sizes = nodes.map((node) => cardSize(node, unit));
  const cellWidth = Math.max(...sizes.map((size) => size.width));
  const cellHeight = Math.max(...sizes.map((size) => size.height));
  // try every number of columns and keep the grid whose rectangle is closest to a square
  let columns = 1;
  let squareness = Infinity;
  for (let candidate = 1; candidate <= nodes.length; candidate++) {
    const rows = Math.ceil(nodes.length / candidate);
    const width = candidate * (cellWidth + gap) - gap;
    const height = rows * (cellHeight + gap) - gap;
    const score = Math.max(width / height, height / width);
    if (score < squareness) {
      squareness = score;
      columns = candidate;
    }
  }
  const offsets = new Map<string, Point>();
  nodes.forEach((node, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    offsets.set(node.id, { x: (column + 0.5) * (cellWidth + gap) - (columns * (cellWidth + gap)) / 2, y: -((row + 0.5) * (cellHeight + gap)) + (Math.ceil(nodes.length / columns) * (cellHeight + gap)) / 2, z: 0 });
  });
  return {
    id,
    width: columns * (cellWidth + gap) - gap,
    height: Math.ceil(nodes.length / columns) * (cellHeight + gap) - gap,
    offsets,
  };
}

/** Packs the cluster rectangles side by side into an overall region as square as the shapes allow. */
function packRects(rects: readonly ClusterRect[], gap: number): Map<string, Point> {
  const sorted = [...rects].sort((a, b) => b.width * b.height - a.width * a.height || a.id.localeCompare(b.id));
  const area = sorted.reduce((sum, rect) => sum + rect.width * rect.height, 0);
  const side = Math.sqrt(area);
  let best: { positions: Map<string, Point>; score: number } | null = null;
  for (let attempt = 0; attempt < 24; attempt++) {
    const target = side * (0.4 + attempt * 0.08);
    const positions = new Map<string, Point>();
    let x = 0;
    let y = 0;
    let rowHeight = 0;
    let width = 0;
    for (const rect of sorted) {
      if (x > 0 && x + rect.width > target) {
        y -= rowHeight + gap;
        x = 0;
        rowHeight = 0;
      }
      positions.set(rect.id, { x: x + rect.width / 2, y: y - rect.height / 2, z: 0 });
      x += rect.width + gap;
      rowHeight = Math.max(rowHeight, rect.height);
      width = Math.max(width, x - gap);
    }
    const height = -y + rowHeight;
    const score = Math.max(width / height, height / width);
    if (best === null || score < best.score) best = { positions, score };
  }
  return best!.positions;
}

/**
 * The data model in a plane, each cluster in a regular rectangle and the rectangles packed into a nearly square region.
 * Unlike the dagre layers, the shape of a cluster is whichever grid reads best, not a chain following its links.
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
  const centres = packRects(rects, Math.max(options.gap, gap));
  const positions = new Map<string, Point>();
  for (const rect of rects) {
    const center = centres.get(rect.id)!;
    for (const [id, at] of rect.offsets) positions.set(id, { x: center.x + at.x, y: center.y + at.y, z: 0 });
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

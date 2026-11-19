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

import type { Point } from '../../clusters/operations/cluster-bounds';
import { CARD_LINE_IN_RADII } from '../../../graph/model/data-class';
import type { GraphNode } from '../../../graph/model/graph-node';
import type { SphereSystem } from '../../clusters/spheres/sphere-systems';

const groupOf = (node: GraphNode): string => node.id.slice(node.id.indexOf('.') + 1);

/** Sorts the cards of a cluster group by group (`model.7.a` next to `service.7.a`). */
export const cardOrder = (a: GraphNode, b: GraphNode): number => (groupOf(a) < groupOf(b) ? -1 : groupOf(a) > groupOf(b) ? 1 : a.id < b.id ? -1 : 1);

interface Group {
  operations?: GraphNode;
  data?: GraphNode;
}

export interface ClassGrid {
  /** Where each card stands from the middle of the grid. */
  offsets: Map<GraphNode, Point>;
  /** How far the grid reaches from its middle. */
  reach: number;
}

/**
 * The cards of a system at its middle, clear of one another: a group of the cluster is a column with its operations on
 * top and its data right under them, the groups side by side, in bands when there are many. Columns and rows are as
 * wide and as high as the cards they hold.
 */
export function classGrid(cards: readonly GraphNode[], unit: number): ClassGrid {
  const margin = 0.25 * unit;
  const size = (node: GraphNode | undefined, key: 'cardWidth' | 'cardHeight') => (node ? (node.read<number>(key) ?? (node.read<number>('occupies') ?? 1) * CARD_LINE_IN_RADII) * unit : 0);
  const span = (lengths: readonly number[]) => lengths.reduce((sum, length) => sum + length, 0) + margin * Math.max(0, lengths.length - 1);
  const groups = new Map<string, Group>();
  for (const node of [...cards].sort(cardOrder)) {
    const entry = groups.get(groupOf(node)) ?? {};
    if (node.read<string>('kind') === 'model') entry.data = node;
    else entry.operations = node;
    groups.set(groupOf(node), entry);
  }
  const columns = Math.ceil(Math.sqrt(groups.size));
  const bands = [...groups.values()].reduce<Group[][]>((rows, group, index) => {
    if (index % columns === 0) rows.push([]);
    rows[rows.length - 1].push(group);
    return rows;
  }, []);
  const widths = Array.from({ length: columns }, (_, column) => Math.max(0, ...bands.map((band) => Math.max(size(band[column]?.operations, 'cardWidth'), size(band[column]?.data, 'cardWidth')))));
  const rowHeights = bands.map((band) => [Math.max(0, ...band.map((group) => size(group.operations, 'cardHeight'))), Math.max(0, ...band.map((group) => size(group.data, 'cardHeight')))]);
  const bandHeights = rowHeights.map((heights) => span(heights.filter((height) => height > 0)));
  const [width, height] = [span(widths), span(bandHeights)];

  const offsets = new Map<GraphNode, Point>();
  let top = height / 2;
  bands.forEach((band, bandIndex) => {
    const [operationsHeight, dataHeight] = rowHeights[bandIndex];
    band.forEach((group, column) => {
      const x = -width / 2 + widths.slice(0, column).reduce((sum, w) => sum + w + margin, 0) + widths[column] / 2;
      if (group.operations) offsets.set(group.operations, { x, y: top - operationsHeight / 2, z: 0 });
      if (group.data) offsets.set(group.data, { x, y: top - (operationsHeight > 0 ? operationsHeight + margin : 0) - dataHeight / 2, z: 0 });
    });
    top -= bandHeights[bandIndex] + margin;
  });
  return { offsets, reach: cards.length > 0 ? Math.hypot(width, height) / 2 : 0 };
}

/** Puts the cards of each system at its middle, laid out by `classGrid`. */
export function placeClasses(classes: readonly GraphNode[], systemOf: (node: GraphNode) => SphereSystem | undefined, unit: number): void {
  const bySystem = new Map<SphereSystem, GraphNode[]>();
  for (const node of classes) {
    const system = systemOf(node);
    if (system) bySystem.set(system, [...(bySystem.get(system) ?? []), node]);
  }
  for (const [{ center }, sharing] of bySystem) {
    for (const [node, offset] of classGrid(sharing, unit).offsets) Object.assign(node, { x: center.x + offset.x, y: center.y + offset.y, z: center.z });
  }
}

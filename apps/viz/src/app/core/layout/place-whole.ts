/** Laying out one project's graph on its spheres. */

import { Point } from '../cluster/cluster-bounds';
import { NodeLink } from '../cluster/cluster-links';
import { seedPositions } from '../forces/seed-positions';
import { CodeGraph } from '../graph/code-graph';
import { CARD_LINE_IN_RADII, CLUSTER_CARD_KINDS } from '../graph/data-class';
import { idTree } from '../graph/detail-cut';
import { GraphNode } from '../graph/graph-node';
import { clusterSystems } from '../projects/cluster-systems';
import { nestedClusters } from '../projects/nested-clusters';
import { SolarCluster, solarSystem } from '../projects/solar-system';
import { SphereSystem, SystemsKind, buildSystems, countSystems, projectOf, systemLookup } from '../projects/sphere-systems';
import { layerOfNode } from './layer';
import { orientVertically } from './orient';
import { Placement, PlacementOptions } from './placement';

const groupOf = (node: GraphNode): string => node.id.slice(node.id.indexOf('.') + 1);

/** Sorts the cards of a cluster group by group (`model.7.a` next to `service.7.a`). */
export const cardOrder = (a: GraphNode, b: GraphNode): number => (groupOf(a) < groupOf(b) ? -1 : groupOf(a) > groupOf(b) ? 1 : a.id < b.id ? -1 : 1);

/**
 * Puts the cards of each system at its middle, clear of one another: a group of the cluster is a column with its
 * operations on top and its data right under them, the groups side by side, in bands when there are many. Columns and
 * rows are as wide and as high as the cards they hold.
 */
export function placeClasses(classes: readonly GraphNode[], systemOf: (node: GraphNode) => SphereSystem | undefined, unit: number): void {
  const bySystem = new Map<SphereSystem, GraphNode[]>();
  for (const node of classes) {
    const system = systemOf(node);
    if (system) bySystem.set(system, [...(bySystem.get(system) ?? []), node]);
  }
  const margin = 0.25 * unit;
  const size = (node: GraphNode | undefined, key: 'cardWidth' | 'cardHeight') => (node ? (node.read<number>(key) ?? (node.read<number>('occupies') ?? 1) * CARD_LINE_IN_RADII) * unit : 0);
  const span = (lengths: readonly number[]) => lengths.reduce((sum, length) => sum + length, 0) + margin * Math.max(0, lengths.length - 1);
  for (const [{ center }, sharing] of bySystem) {
    const groups = new Map<string, { operations?: GraphNode; data?: GraphNode }>();
    for (const node of [...sharing].sort(cardOrder)) {
      const entry = groups.get(groupOf(node)) ?? {};
      if (node.read<string>('kind') === 'model') entry.data = node;
      else entry.operations = node;
      groups.set(groupOf(node), entry);
    }
    const columns = Math.ceil(Math.sqrt(groups.size));
    const bands = [...groups.values()].reduce<{ operations?: GraphNode; data?: GraphNode }[][]>((rows, group, index) => {
      if (index % columns === 0) rows.push([]);
      rows[rows.length - 1].push(group);
      return rows;
    }, []);
    const widths = Array.from({ length: columns }, (_, column) => Math.max(0, ...bands.map((band) => Math.max(size(band[column]?.operations, 'cardWidth'), size(band[column]?.data, 'cardWidth')))));
    const rowHeights = bands.map((band) => [Math.max(0, ...band.map((group) => size(group.operations, 'cardHeight'))), Math.max(0, ...band.map((group) => size(group.data, 'cardHeight')))]);
    const bandHeights = rowHeights.map((heights) => span(heights.filter((height) => height > 0)));
    const left = center.x - span(widths) / 2;
    let top = center.y + span(bandHeights) / 2;
    bands.forEach((band, bandIndex) => {
      const [operationsHeight, dataHeight] = rowHeights[bandIndex];
      band.forEach((group, column) => {
        const x = left + widths.slice(0, column).reduce((sum, w) => sum + w + margin, 0) + widths[column] / 2;
        if (group.operations) Object.assign(group.operations, { x, y: top - operationsHeight / 2, z: center.z });
        if (group.data) Object.assign(group.data, { x, y: top - (operationsHeight > 0 ? operationsHeight + margin : 0) - dataHeight / 2, z: center.z });
      });
      top -= bandHeights[bandIndex] + margin;
    });
  }
}

/** A stand-in for a node that takes room for several: same cluster, no links. */
export function copyOf(node: GraphNode, copy: number): GraphNode {
  const stand = new GraphNode(`${node.id}\u0000${copy}`);
  for (const key of ['kind', 'group', 'subgroup', 'project']) {
    const value = node.read(key);
    if (value !== null) stand.write(key, value);
  }
  return stand;
}

/** The kinds of link that count as a use. */
export const isUse = (kind: string): boolean => kind !== 'contains';

/**
 * Lays a graph out on spheres without any simulation. The clusters are the nested parts of the hierarchy (a solar
 * system) or the communities of the relations, each a system of concentric spheres; a node sits on the sphere its
 * kind is bound to, the most used ones on the inner spheres, evenly spread in the order of their ids.
 */
export function placeWhole(graph: CodeGraph, options: PlacementOptions): Placement {
  const nodes = graph.nodes.map((source) => {
    const node = new GraphNode(source.id);
    node.write('kind', source.kind);
    const attrs = source.attrs ?? {};
    if (options.groupAttribute !== null && attrs[options.groupAttribute] !== undefined) node.write('group', attrs[options.groupAttribute]);
    if (options.subgroupAttribute && attrs[options.subgroupAttribute] !== undefined) node.write('subgroup', attrs[options.subgroupAttribute]);
    if (attrs['project'] !== undefined) node.write('project', attrs['project']);
    for (const key of ['occupies', 'cardWidth', 'cardHeight']) if (typeof attrs[key] === 'number') node.write(key, attrs[key]);
    // a card is named after what it gathers
    for (const key of ['dataIds', 'operationIds']) if (typeof attrs[key] === 'string') node.write(key, attrs[key]);
    return node;
  });
  // a card stands for several nodes: it keeps the room of as many in the spheres of its cluster
  const weighed = nodes.flatMap((node) => [node, ...Array.from({ length: Math.max(1, node.read<number>('occupies') ?? 1) - 1 }, (_, copy) => copyOf(node, copy))]);
  const gathered = new Set(nodes.filter((node) => CLUSTER_CARD_KINDS.has(node.read<string>('kind') ?? '')).map((node) => node.id));

  const usage: NodeLink[] = [];
  const incoming = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (!isUse(edge.kind)) continue;
    usage.push({ source: edge.source, target: edge.target, weight: edge.count ?? 1 });
    const list = incoming.get(edge.target);
    if (list) list.push(edge.source);
    else incoming.set(edge.target, [edge.source]);
  }
  for (const node of nodes) node.write('relation.in', incoming.get(node.id) ?? []);

  const { unit, gap, depth, spacing } = options;
  const fixedLayers = Object.values(options.layerOf).some((layer) => layer >= 1);
  let kind: SystemsKind = options.systems === 'auto' ? 'hierarchy' : options.systems;
  let keyOf: (node: GraphNode) => string | null = () => null;
  let systems: SphereSystem[] | null = null;
  let solarClusters: readonly SolarCluster[] = [];
  let counts = new Map<string | null, number>([[null, nodes.length]]);
  let arrangement: { weights: ReadonlyMap<string, number>; flow: ReadonlyMap<string, number> } | null = null;

  if (kind === 'hierarchy') {
    const solar = solarSystem(nodes.map((node) => node.id), usage, { depth, unit, gap, spacing, minSize: options.minSize, fixedLayers, flat: options.flat, flatOverrides: options.flatOverrides });
    if (solar.systems.length >= 2) {
      systems = solar.systems;
      keyOf = (node) => solar.clusterOf.get(node.id) ?? null;
      solarClusters = solar.clusters;
    } else {
      kind = 'whole';
    }
  } else if (kind === 'project') {
    keyOf = projectOf;
    counts = countSystems(weighed, projectOf);
  } else if (kind === 'cluster') {
    const clusters = clusterSystems(weighed, usage, options.minSize);
    if ([...clusters.counts.keys()].filter((key) => key !== null).length >= 2) {
      keyOf = clusters.keyOf;
      counts = clusters.counts;
      arrangement = { weights: clusters.weights, flow: clusters.flow };
      if (options.subgroupAttribute && nodes.some((node) => node.read('subgroup') !== null)) {
        const subOf = (node: GraphNode) => (node.read<string>('subgroup') ?? null);
        const nested = nestedClusters(weighed, clusters.keyOf, subOf, usage, { depth, unit, gap, spacing, minSize: options.minSize, fixedLayers, flat: options.flat, flatOverrides: options.flatOverrides });
        systems = nested.systems;
        keyOf = nested.keyOf;
        solarClusters = nested.clusters;
      }
    } else {
      kind = 'whole';
    }
  }

  systems ??= buildSystems(counts, { depth, unit, gap, spacing, fixedLayers, arrangement: arrangement ?? 'ring', flat: kind === 'project' || options.flat });
  const lookup = systemLookup(systems, keyOf);
  const systemById = new Map<string, SphereSystem | undefined>(nodes.map((node) => [node.id, lookup(node)]));
  const first = systems[0];

  // the operations are drawn towards the data they use as a whole: the class itself sits at the middle of its system
  const seeded = usage.filter((link) => !gathered.has(link.source) && !gathered.has(link.target));
  const reachOf = (node: GraphNode): number => {
    const width = node.read<number>('cardWidth');
    const height = node.read<number>('cardHeight');
    return width !== null && height !== null ? (Math.hypot(width, height) / 2) * unit : 0;
  };
  seedPositions(nodes, (node) => systemById.get(node.id) ?? first, (node) => layerOfNode(options.layerOf, node), seeded, reachOf);
  placeClasses(nodes.filter((node) => gathered.has(node.id)), (node) => systemById.get(node.id), unit);
  if (options.orient) orientVertically(nodes, (node) => systemById.get(node.id), gathered);

  const positions = new Map<string, Point>(nodes.map((node) => [node.id, { x: node.x, y: node.y, z: node.z }]));
  const centres = middles(positions);
  return {
    kind: systems.length > 1 ? kind : 'whole',
    systems,
    solarClusters,
    blocks: [],
    languageBoxes: [],
    positions,
    systemOf: (id) => systemById.get(id),
    blockOf: () => undefined,
    positionOf: (id, closed = false) => (closed ? (centres.get(id) ?? positions.get(id)) : (positions.get(id) ?? centres.get(id))),
  };
}

/** The middle of what is inside each part of the hierarchy, itself included, folders that are only implied too. */
export function middles(positions: ReadonlyMap<string, Point>): Map<string, Point> {
  const tree = idTree([...positions.keys()]);
  const sums = new Map<string, { x: number; y: number; z: number; count: number }>();
  const roots = [...tree.values()].filter((entry) => entry.parent === null);
  const visit = (id: string): { x: number; y: number; z: number; count: number } => {
    const entry = tree.get(id);
    const sum = { x: 0, y: 0, z: 0, count: 0 };
    const own = entry?.exists ? positions.get(id) : undefined;
    if (own) {
      sum.x = own.x;
      sum.y = own.y;
      sum.z = own.z;
      sum.count = 1;
    }
    for (const child of entry?.children ?? []) {
      const part = visit(child);
      sum.x += part.x;
      sum.y += part.y;
      sum.z += part.z;
      sum.count += part.count;
    }
    sums.set(id, sum);
    return sum;
  };
  roots.forEach((root) => visit(root.id));
  return new Map([...sums].filter(([, sum]) => sum.count > 0).map(([id, sum]) => [id, { x: sum.x / sum.count, y: sum.y / sum.count, z: sum.z / sum.count }]));
}

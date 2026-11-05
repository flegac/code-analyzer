import type { Point } from '../cluster/cluster-bounds';
import type { NodeLink } from '../cluster/cluster-links';
import { seedPositions } from '../forces/seed-positions';
import { CARD_LINE_IN_RADII, CLUSTER_CARD_KINDS } from '../graph/data-class';
import { GraphNode } from '../graph/graph-node';
import type { CodeGraph } from '../graph/code-graph';
import { idTree } from '../graph/detail-cut';
import { clusterSystems } from '../projects/cluster-systems';
import { nestedClusters } from '../projects/nested-clusters';
import { type SolarCluster, solarSystem } from '../projects/solar-system';
import { type SphereSystem, type SystemsBy, type SystemsKind, buildSystems, countSystems, projectOf, systemLookup } from '../projects/sphere-systems';

export interface PlacementOptions {
  systems: SystemsBy;
  /** Number of concentric spheres of a system. */
  depth: number;
  /** Radius of a node. */
  unit: number;
  /** Room between two spheres. */
  gap: number;
  /** The centres of the clusters are kept in one plane. */
  flat?: boolean;
  /** A part with fewer nodes than this is not a cluster. */
  minSize: number;
  /** The sphere (1 = innermost) each kind of object is bound to, 0 for none. */
  layerOf: Readonly<Record<string, number>>;
  /** The attribute naming the cluster of a node when the clusters are the communities of the relations. */
  groupAttribute: string | null;
  /** The attribute naming the sub-cluster of a node, when the clusters hold sub-clusters. */
  subgroupAttribute?: string | null;
}

/** Where every node of a graph stands, worked out from the graph alone: the same graph always gets the same places. */
export interface Placement {
  kind: SystemsKind;
  systems: readonly SphereSystem[];
  /** The nested spheres of the hierarchy, outermost first; none unless the clusters are the folders, files and classes. */
  solarClusters: readonly SolarCluster[];
  positions: ReadonlyMap<string, Point>;
  /** The system a node lives in. */
  systemOf(id: string): SphereSystem | undefined;
  /**
   * Where to draw `id`. A part of the hierarchy that stands for what is inside it (a folder, a file or a class shown
   * closed) is drawn at the middle of its content; any other node at its own place.
   */
  positionOf(id: string, closed?: boolean): Point | undefined;
}

/** Sorts the cards of a cluster group by group (`model.7.a` next to `service.7.a`), the data before the operations. */
const cardOrder = (a: GraphNode, b: GraphNode): number => {
  const group = (node: GraphNode) => node.id.slice(node.id.indexOf('.') + 1);
  return group(a) < group(b) ? -1 : group(a) > group(b) ? 1 : a.id < b.id ? -1 : 1;
};

/**
 * Puts the cards of each system at its middle, side by side in a grid, clear of one another: a cluster is a data class
 * and a service class, and the small sub-clusters that share a system bring theirs. Columns and rows are as wide and as
 * high as the cards they hold.
 */
function placeClasses(classes: readonly GraphNode[], systemOf: (node: GraphNode) => SphereSystem | undefined, unit: number): void {
  const bySystem = new Map<SphereSystem, GraphNode[]>();
  for (const node of classes) {
    const system = systemOf(node);
    if (system) bySystem.set(system, [...(bySystem.get(system) ?? []), node]);
  }
  const margin = 0.25 * unit;
  for (const [{ center }, sharing] of bySystem) {
    const ordered = [...sharing].sort(cardOrder);
    const size = (node: GraphNode, key: 'cardWidth' | 'cardHeight') => (node.read<number>(key) ?? (node.read<number>('occupies') ?? 1) * CARD_LINE_IN_RADII) * unit;
    const columns = Math.ceil(Math.sqrt(ordered.length));
    const rows = Math.ceil(ordered.length / columns);
    const widths = Array.from({ length: columns }, (_, column) => Math.max(...ordered.filter((_, index) => index % columns === column).map((node) => size(node, 'cardWidth'))));
    const heights = Array.from({ length: rows }, (_, row) => Math.max(...ordered.filter((_, index) => Math.floor(index / columns) === row).map((node) => size(node, 'cardHeight'))));
    const span = (lengths: readonly number[]) => lengths.reduce((sum, length) => sum + length, 0) + margin * (lengths.length - 1);
    const left = center.x - span(widths) / 2;
    const top = center.y + span(heights) / 2;
    ordered.forEach((node, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      node.x = left + widths.slice(0, column).reduce((sum, w) => sum + w + margin, 0) + widths[column] / 2;
      node.y = top - heights.slice(0, row).reduce((sum, h) => sum + h + margin, 0) - heights[row] / 2;
      node.z = center.z;
    });
  }
}

/** A stand-in for a node that takes room for several: same cluster, no links. */
function copyOf(node: GraphNode, copy: number): GraphNode {
  const stand = new GraphNode(`${node.id}\u0000${copy}`);
  for (const key of ['kind', 'group', 'subgroup', 'project']) {
    const value = node.read(key);
    if (value !== null) stand.write(key, value);
  }
  return stand;
}

/** The kinds of link that count as a use. */
const isUse = (kind: string): boolean => kind !== 'contains';

/**
 * Lays a graph out on spheres without any simulation. The clusters are the nested parts of the hierarchy (a solar
 * system) or the communities of the relations, each a system of concentric spheres; a node sits on the sphere its
 * kind is bound to, the most used ones on the inner spheres, evenly spread in the order of their ids.
 */
export function placeGraph(graph: CodeGraph, options: PlacementOptions): Placement {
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

  const { unit, gap, depth } = options;
  const fixedLayers = Object.values(options.layerOf).some((layer) => layer >= 1);
  let kind: SystemsKind = options.systems === 'auto' ? 'hierarchy' : options.systems;
  let keyOf: (node: GraphNode) => string | null = () => null;
  let systems: SphereSystem[] | null = null;
  let solarClusters: readonly SolarCluster[] = [];
  let counts = new Map<string | null, number>([[null, nodes.length]]);
  let arrangement: { weights: ReadonlyMap<string, number>; flow: ReadonlyMap<string, number> } | null = null;

  if (kind === 'hierarchy') {
    const solar = solarSystem(nodes.map((node) => node.id), usage, { depth, unit, gap, minSize: options.minSize, fixedLayers, flat: options.flat });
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
        const nested = nestedClusters(weighed, clusters.keyOf, subOf, usage, { depth, unit, gap, minSize: options.minSize, fixedLayers, flat: options.flat });
        systems = nested.systems;
        keyOf = nested.keyOf;
        solarClusters = nested.clusters;
      }
    } else {
      kind = 'whole';
    }
  }

  systems ??= buildSystems(counts, { depth, unit, gap, fixedLayers, arrangement: arrangement ?? 'ring', flat: options.flat });
  const lookup = systemLookup(systems, keyOf);
  const systemById = new Map<string, SphereSystem | undefined>(nodes.map((node) => [node.id, lookup(node)]));
  const first = systems[0];

  // the operations are drawn towards the data they use as a whole: the class itself sits at the middle of its system
  const seeded = usage.filter((link) => !gathered.has(link.source) && !gathered.has(link.target));
  seedPositions(nodes, (node) => systemById.get(node.id) ?? first, (node) => options.layerOf[node.read<string>('kind') ?? ''] ?? 0, seeded);
  placeClasses(nodes.filter((node) => gathered.has(node.id)), (node) => systemById.get(node.id), unit);

  const positions = new Map<string, Point>(nodes.map((node) => [node.id, { x: node.x, y: node.y, z: node.z }]));
  const centres = middles(positions);
  return {
    kind: systems.length > 1 ? kind : 'whole',
    systems,
    solarClusters,
    positions,
    systemOf: (id) => systemById.get(id),
    positionOf: (id, closed = false) => (closed ? (centres.get(id) ?? positions.get(id)) : (positions.get(id) ?? centres.get(id))),
  };
}

/** The middle of what is inside each part of the hierarchy, itself included, folders that are only implied too. */
function middles(positions: ReadonlyMap<string, Point>): Map<string, Point> {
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

import { type FlatOverrides, isFlat, projectFlatKey } from '../cluster/flat-clusters';
import type { Point } from '../cluster/cluster-bounds';
import type { NodeLink } from '../cluster/cluster-links';
import { seedPositions } from '../forces/seed-positions';
import { CARD_LINE_IN_RADII, CLUSTER_CARD_KINDS } from '../graph/data-class';
import { GraphNode } from '../graph/graph-node';
import type { CodeGraph } from '../graph/code-graph';
import { idTree } from '../graph/detail-cut';
import { clusterSystems } from '../projects/cluster-systems';
import { nestedClusters } from '../projects/nested-clusters';
import type { ProjectBlock } from '../cluster/project-block';
import { clearLinks, type ClearanceLink } from './link-clearance';
import { type BlockSize, arrangeBlocks, blockLabel, captionPieces, languagesOf, layoutCaption, projectUses, projectsOfNodes } from '../projects/project-blocks';
import { type SolarCluster, solarSystem } from '../projects/solar-system';
import { type SphereSystem, type SystemsBy, type SystemsKind, buildSystems, countSystems, outerRadius, projectOf, systemLookup } from '../projects/sphere-systems';

export interface PlacementOptions {
  systems: SystemsBy;
  /** Number of concentric spheres of a system. */
  depth: number;
  /** Radius of a node. */
  unit: number;
  /** Room between two spheres. */
  gap: number;
  /** Room around the nodes inside a cluster, as a multiple of the tightest one. */
  spacing?: number;
  /** The centres of the clusters are kept in one plane. */
  flat?: boolean;
  /** Clusters and project boxes (by `projectFlatKey`) that are, or are not, kept in a plane whatever `flat` says. */
  flatOverrides?: FlatOverrides;
  /** A part with fewer nodes than this is not a cluster. */
  minSize: number;
  /** The sphere (1 = innermost) each kind of object is bound to, 0 for none. */
  layerOf: Readonly<Record<string, number>>;
  /** The attribute naming the cluster of a node when the clusters are the communities of the relations. */
  groupAttribute: string | null;
  /** The attribute naming the sub-cluster of a node, when the clusters hold sub-clusters. */
  subgroupAttribute?: string | null;
  /** Each sub-project is laid out on its own in a block, the blocks standing in layers (default: yes). */
  projectBlocks?: boolean;
  /** Every project of the code base with its languages, also those the view shows nothing of: they keep their block. */
  projects?: readonly (readonly [string, readonly string[]])[];
}

/** Where every node of a graph stands, worked out from the graph alone: the same graph always gets the same places. */
export interface Placement {
  kind: SystemsKind;
  systems: readonly SphereSystem[];
  /** The nested spheres of the hierarchy, outermost first; none unless the clusters are the folders, files and classes. */
  solarClusters: readonly SolarCluster[];
  /** The sub-projects, each laid out on its own, when the graph has more than one; none otherwise. */
  blocks: readonly ProjectBlock[];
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
function placeWhole(graph: CodeGraph, options: PlacementOptions): Placement {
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
  seedPositions(nodes, (node) => systemById.get(node.id) ?? first, (node) => options.layerOf[node.read<string>('kind') ?? ''] ?? 0, seeded, reachOf);
  placeClasses(nodes.filter((node) => gathered.has(node.id)), (node) => systemById.get(node.id), unit);

  const positions = new Map<string, Point>(nodes.map((node) => [node.id, { x: node.x, y: node.y, z: node.z }]));
  const centres = middles(positions);
  return {
    kind: systems.length > 1 ? kind : 'whole',
    systems,
    solarClusters,
    blocks: [],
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

/** Room kept around the nodes of a block for its frame, in node radii. */
const FRAME_MARGIN = 4;
/** Share of the size of a block added all around it. */
const FRAME_GROWTH = 0.1;
/** The least side of a block, as a share of the side of the biggest one: a small project stays readable. */
const MIN_BLOCK_SHARE = 0.4;
/** Moving blocks aside from the links may enlarge the drawing by this much, or as far as it stays this many times wider than high (or the reverse). */
const MAX_CLEARANCE_GROWTH = 1.15;
const MAX_ASPECT = 2;

/** The box holding the nodes, the spheres and the clusters of a placement. */
function extentOf(placement: Placement): { min: Point; max: Point } {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  const include = (at: Point, reach: number): void => {
    for (const axis of ['x', 'y', 'z'] as const) {
      min[axis] = Math.min(min[axis], at[axis] - reach);
      max[axis] = Math.max(max[axis], at[axis] + reach);
    }
  };
  for (const at of placement.positions.values()) include(at, 0);
  for (const system of placement.systems) include(system.center, outerRadius(system));
  for (const cluster of placement.solarClusters) include(cluster.center, cluster.radius);
  return { min, max };
}

const shifted = (at: Point, by: Point): Point => ({ x: at.x + by.x, y: at.y + by.y, z: at.z + by.z });

/**
 * Lays a graph out on spheres. A graph of several sub-projects gets each laid out on its own, as if it were the only
 * one, in a block; the blocks then stand in layers worked out from the links between them. Any other graph is laid out
 * as a whole.
 */
export function placeGraph(graph: CodeGraph, options: PlacementOptions): Placement {
  const projectOf = options.projectBlocks === false ? new Map<string, string>() : projectsOfNodes(graph, (options.projects ?? []).map(([name]) => name));
  const known = new Map(options.projects ?? []);
  const projects = projectOf.size === 0 ? [] : [...new Set([...projectOf.values(), ...known.keys()])].sort();
  if (projects.length < 2) return placeWhole(graph, options);

  const measured = projects.map((project) => {
    const nodes = graph.nodes.filter((node) => projectOf.get(node.id) === project);
    const ids = new Set(nodes.map((node) => node.id));
    const part: CodeGraph = { ...graph, nodes, edges: graph.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)) };
    const placement = placeWhole(part, { ...options, flat: isFlat(options.flatOverrides, projectFlatKey(project), options.flat ?? false) });
    // a project the view shows nothing of keeps a block, empty
    const { min, max } = nodes.length === 0 ? { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } } : extentOf(placement);
    // the spheres seen in perspective reach past the plane of the frame: the room grows with the block
    const margin = FRAME_MARGIN * options.unit + FRAME_GROWTH * Math.max(max.x - min.x, max.y - min.y);
    return { project, nodes, placement, min, max, margin };
  });
  const biggest = Math.max(...measured.map(({ min, max, margin }) => Math.max(max.x - min.x, max.y - min.y) + 2 * margin));
  // a small project keeps a share of the biggest one's room, and its name is as big as theirs
  const floor = MIN_BLOCK_SHARE * biggest;
  const parts = measured.map((part) => {
    const { project, nodes, min, max, margin } = part;
    // the caption has a band of its own: a small project is not smaller than its name
    const label = blockLabel(project);
    const shownLanguages = languagesOf(graph, projectOf, project);
    const languages = shownLanguages.length > 0 ? shownLanguages : [...(known.get(project) ?? [])];
    // a project the view shows nothing of is folded: its title, over an empty box
    const content = nodes.length === 0 ? { width: 0, height: 0 } : { width: Math.max(max.x - min.x + 2 * margin, floor), height: Math.max(max.y - min.y + 2 * margin, floor) };
    const caption = layoutCaption(captionPieces(label, languages, nodes.length), content, options.unit, biggest);
    return { ...part, label, languages, caption, content };
  });

  const sizeOf = ({ content, caption }: (typeof parts)[number]): { width: number; height: number } => ({
    width: Math.max(content.width, caption.width),
    height: content.height + caption.band,
  });
  const sizes: BlockSize[] = parts.map((part) => ({ id: part.project, ...sizeOf(part) }));
  const gap = 2 * FRAME_MARGIN * options.unit;
  const arrangement = arrangeBlocks(sizes, projectUses(graph, projectOf), gap);
  const partOf = new Map(parts.map((part) => [part.project, part] as const));
  // where a node stands from the middle of its block, caption band included
  const inBlock = (id: string): Point | undefined => {
    const part = partOf.get(projectOf.get(id) ?? '');
    const at = part?.placement.positions.get(id);
    return part && at ? { x: at.x - (part.min.x + part.max.x) / 2, y: at.y - (part.min.y + part.max.y) / 2 - part.caption.band / 2, z: 0 } : undefined;
  };
  const crossings: ClearanceLink[] = [];
  for (const edge of graph.edges) {
    const from = projectOf.get(edge.source);
    const to = projectOf.get(edge.target);
    const sourceOffset = inBlock(edge.source);
    const targetOffset = inBlock(edge.target);
    if (edge.kind !== 'contains' && from !== undefined && to !== undefined && from !== to && sourceOffset && targetOffset) {
      crossings.push({ source: from, target: to, sourceOffset, targetOffset });
    }
  }
  // links run beside the blocks, not through them
  const moved = clearLinks(
    sizes.map((size) => ({ ...size, center: arrangement.centers.get(size.id)!, room: arrangement.slack.get(size.id) })),
    crossings,
    { clearance: gap / 4, gap },
  );
  // a compact drawing comes before clear links: when the moves widen it too much they are given up
  const reach = (centers: ReadonlyMap<string, Point>): { width: number; height: number } => {
    const edges = sizes.map((size) => ({ left: centers.get(size.id)!.x - size.width / 2, right: centers.get(size.id)!.x + size.width / 2, bottom: centers.get(size.id)!.y - size.height / 2, top: centers.get(size.id)!.y + size.height / 2 }));
    return { width: Math.max(...edges.map((e) => e.right)) - Math.min(...edges.map((e) => e.left)), height: Math.max(...edges.map((e) => e.top)) - Math.min(...edges.map((e) => e.bottom)) };
  };
  const before = reach(arrangement.centers);
  const after = reach(moved);
  const proportionate = after.width <= Math.max(before.width * MAX_CLEARANCE_GROWTH, after.height * MAX_ASPECT) && after.height <= Math.max(before.height * MAX_CLEARANCE_GROWTH, after.width * MAX_ASPECT);
  const cleared = proportionate ? moved : arrangement.centers;

  const offsets = new Map<string, Point>();
  const blocks: ProjectBlock[] = parts.map((part) => {
    const { project, nodes, min, max, margin, label, languages, caption } = part;
    const target = cleared.get(project)!;
    const middle = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
    // the rendering sits below the band of the caption
    offsets.set(project, { x: target.x - middle.x, y: target.y - caption.band / 2 - middle.y, z: -middle.z });
    return {
      id: project,
      label,
      languages,
      layer: arrangement.layers.get(project) ?? 0,
      center: target,
      ...sizeOf(part),
      caption,
      depth: max.z - min.z + 2 * margin,
      nodeCount: nodes.length,
    };
  });

  const placementOf = new Map(parts.map((part) => [part.project, part.placement] as const));
  const systemMoves = new Map<SphereSystem, SphereSystem>();
  const systems = parts.flatMap(({ project, placement }) =>
    placement.systems.map((system) => {
      const moved = { ...system, center: shifted(system.center, offsets.get(project)!) };
      systemMoves.set(system, moved);
      return moved;
    }),
  );
  const solarClusters = parts.flatMap(({ project, placement }) => placement.solarClusters.map((cluster) => ({ ...cluster, center: shifted(cluster.center, offsets.get(project)!) })));
  const positions = new Map<string, Point>();
  for (const { project, placement } of parts) for (const [id, at] of placement.positions) positions.set(id, shifted(at, offsets.get(project)!));

  const owner = (id: string): { placement: Placement; offset: Point } | undefined => {
    const project = projectOf.get(id);
    const placement = project === undefined ? undefined : placementOf.get(project);
    return placement && project !== undefined ? { placement, offset: offsets.get(project)! } : undefined;
  };
  return {
    kind: parts.map(({ placement }) => placement.kind).find((kind) => kind !== 'whole') ?? 'whole',
    systems,
    solarClusters,
    blocks,
    positions,
    systemOf: (id) => {
      const found = owner(id)?.placement.systemOf(id);
      return found ? (systemMoves.get(found) ?? found) : undefined;
    },
    positionOf: (id, closed = false) => {
      const found = owner(id);
      const at = found?.placement.positionOf(id, closed);
      return at && found ? shifted(at, found.offset) : undefined;
    },
  };
}

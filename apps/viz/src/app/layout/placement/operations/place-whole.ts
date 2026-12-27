/** Laying out one project's graph on its spheres. */

import { Point } from '../../clusters/operations/cluster-bounds';
import { NodeLink } from '../../clusters/operations/cluster-links';
import { seedPositions } from '../forces/seed-positions';
import { CodeGraph } from '../../../graph/model/code-graph';
import { CLUSTER_CARD_KINDS, cardReach } from '../../../graph/model/data-class';
import { idTree } from '../../../graph/operations/detail-cut';
import { GraphNode } from '../../../graph/model/graph-node';
import { clusterSystems } from '../../clusters/spheres/cluster-systems';
import { nestedClusters } from '../../clusters/spheres/nested-clusters';
import { SolarCluster, solarSystem } from '../../clusters/spheres/solar-system';
import { type SystemRoom } from '../../clusters/spheres/layers';
import { SphereSystem, SystemsKind, buildSystems, countSystems, projectOf, systemLookup } from '../../clusters/spheres/sphere-systems';
import { classGrid, placeClasses } from './class-grid';
import { layerOfNode } from './layer';
import { orientVertically } from './orient';
import { Placement, PlacementOptions } from './placement';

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
 * The surface a sphere needs for each unit of surface of the cards on it: seen from any side it shows a disc of a
 * quarter of its surface, here twice the cards, for those of its far side not to hide behind those of the near one.
 */
const CARD_SPREAD = 8;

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
  // the cards are not points: one on a sphere keeps what is around it clear of its whole size, the cards at the middle push the spheres out
  const byId = new Map(nodes.map((node) => [node.id, node] as const));
  const reachOf = (node: GraphNode): number => (gathered.has(node.id) ? 0 : (cardReach(node) ?? 0) * options.unit);
  const roomOf = (members: readonly GraphNode[]): SystemRoom => {
    const cards = members.filter((node) => reachOf(node) > 0).map((node) => ({ reach: reachOf(node), layer: layerOfNode(options.layerOf, node), area: node.read<number>('cardWidth')! * node.read<number>('cardHeight')! * options.unit ** 2 }));
    return {
      // a card on a free layer may land on any of them
      reach: (layer, layers) => cards.reduce((far, card) => (card.layer < 1 || Math.min(card.layer, layers) - 1 === layer ? Math.max(far, card.reach) : far), 0),
      core: classGrid(members.filter((node) => gathered.has(node.id)), options.unit).reach,
      // a card on a free layer counts for its share of each
      spread: (layer, layers) => CARD_SPREAD * cards.reduce((area, card) => area + (card.layer < 1 ? card.area / layers : Math.min(card.layer, layers) - 1 === layer ? card.area : 0), 0),
    };
  };
  const footprint = { roomOf: (ids: readonly string[]) => roomOf(ids.flatMap((id) => byId.get(id) ?? [])) };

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
    const solar = solarSystem(nodes.map((node) => node.id), usage, { depth, unit, gap, spacing, minSize: options.minSize, fixedLayers, flat: options.flat, flatOverrides: options.flatOverrides, ...footprint });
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
        const nested = nestedClusters(weighed, clusters.keyOf, subOf, usage, { depth, unit, gap, spacing, minSize: options.minSize, fixedLayers, flat: options.flat, flatOverrides: options.flatOverrides, ...footprint });
        systems = nested.systems;
        keyOf = nested.keyOf;
        solarClusters = nested.clusters;
      }
    } else {
      kind = 'whole';
    }
  }

  if (!systems) {
    const grouped = new Map<string | null, GraphNode[]>();
    for (const node of nodes) (grouped.get(keyOf(node)) ?? grouped.set(keyOf(node), []).get(keyOf(node))!).push(node);
    systems = buildSystems(counts, { depth, unit, gap, spacing, fixedLayers, arrangement: arrangement ?? 'ring', flat: kind === 'project' || options.flat, roomOf: (id) => roomOf(grouped.get(id) ?? []) });
  }
  const lookup = systemLookup(systems, keyOf);
  const systemById = new Map<string, SphereSystem | undefined>(nodes.map((node) => [node.id, lookup(node)]));
  const first = systems[0];

  // the operations are drawn towards the data they use as a whole: the class itself sits at the middle of its system
  const seeded = usage.filter((link) => !gathered.has(link.source) && !gathered.has(link.target));
  seedPositions(nodes, (node) => systemById.get(node.id) ?? first, (node) => layerOfNode(options.layerOf, node), seeded, reachOf, unit);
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

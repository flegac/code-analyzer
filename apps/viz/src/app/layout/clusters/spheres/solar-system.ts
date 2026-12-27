import { type FlatOverrides, isFlat } from '../operations/flat-clusters';
import type { Point } from '../operations/cluster-bounds';
import { type NodeLink, pairKey } from '../operations/cluster-links';
import { idTree } from '../../../graph/operations/detail-cut';
import type { SphereSystem } from './sphere-systems';
import { roomBetween } from './cluster-room';
import { directedKey } from './flow';
import { MARGIN, POINTS, type SystemRoom, outerReach, ownLayers } from './layers';
import { packSpheres } from './system-pack';

/** A cluster of the hierarchy, as a sphere holding its sub-clusters at the middle and its own nodes on spheres around them. */
export interface SolarCluster {
  id: string;
  parent: string | null;
  /** 0 for the outermost. */
  depth: number;
  center: Point;
  /** Radius of the sphere holding everything in it. */
  radius: number;
  /** What to call it when its id is not a name (the sub-clusters of a community). */
  name?: string;
  /** The name the cluster was made from, when its id is that name made fit to be an id. */
  key?: string;
}

export interface SolarSystem {
  clusters: SolarCluster[];
  /** The spheres the nodes sit on, one set per cluster that has nodes of its own. */
  systems: SphereSystem[];
  /** The cluster each node sits in. */
  clusterOf: Map<string, string>;
}

export interface SolarOptions {
  /** Number of concentric spheres for the nodes of a cluster. */
  depth: number;
  /** Radius of a node. */
  unit: number;
  /** Room between two spheres. */
  gap: number;
  /** A part with fewer nodes inside than this is not a cluster: its nodes belong to the one around it. */
  minSize: number;
  /** Every cluster gets `depth` layers, whatever its size: each layer is a dimension (data, operations...) of its own. */
  fixedLayers?: boolean;
  /** Room around the nodes inside a cluster, as a multiple of the tightest one. */
  spacing?: number;
  /** Deepest level of clusters; none are made below it. */
  maxLevels?: number;
  /** The centres of the clusters are kept in one plane. */
  flat?: boolean;
  /** Clusters whose own sub-clusters are, or are not, kept in a plane whatever `flat` says. */
  flatOverrides?: FlatOverrides;
  /** What the own nodes of a cluster take beyond their number (cards); points without. */
  roomOf?: (ids: readonly string[]) => SystemRoom;
}

interface Built {
  id: string;
  name?: string;
  direct: string[];
  subs: Built[];
  /** Radii of the spheres of the direct nodes, innermost first; none without. */
  layers: number[];
  /** How far the widest direct node of the outermost layer reaches beyond it. */
  reach: number;
  radius: number;
  /** Where each sub-cluster stands, around the centre. */
  offsets: Map<string, Point>;
}

const ROOT = '\u0000root';
/** A cluster with this many nodes of its own has them told apart by the way they use one another. */
const FLOW_SPLIT_FROM = 100;
/** Neither side of such a split holds less than this share of the nodes: a cluster that hardly has a side is left whole. */
const FLOW_SPLIT_SHARE = 0.1;
const MAX_LEVELS = 12;
/** The nodes of a cluster stay at its middle unless that makes the sphere this much bigger. */
const SUN_TOLERANCE = 1.25;
const ORIGIN: Point = { x: 0, y: 0, z: 0 };

/**
 * The hierarchy as nested spheres: a cluster is a sphere with its sub-clusters packed at the middle, each a sphere in
 * turn, and its own nodes on 1 to 3 layers around them; and so on down. Sub-clusters that use one
 * another most (`links`) stand side by side. The size of each sphere comes from what is inside it, so that no sphere
 * overlaps another and the space is used evenly.
 */
export function solarSystem(ids: readonly string[], linkList: Iterable<NodeLink>, options: SolarOptions): SolarSystem {
  const links = [...linkList];
  const tree = idTree(ids);
  const levels = options.maxLevels ?? MAX_LEVELS;
  const roots = [...tree.values()].filter((entry) => entry.parent === null).map((entry) => entry.id);
  const subtree = (id: string): string[] => {
    const found: string[] = [];
    const stack = [id];
    for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
      const entry = tree.get(current);
      if (!entry) continue;
      if (entry.exists) found.push(current);
      stack.push(...entry.children);
    }
    return found;
  };

  const make = (id: string, level: number): Built => {
    const entry = tree.get(id);
    const built: Built = { id, direct: entry?.exists ? [id] : [], subs: [], layers: [], reach: 0, radius: 0, offsets: new Map() };
    for (const child of entry?.children ?? []) {
      const childEntry = tree.get(child);
      if (!childEntry) continue;
      const inside = childEntry.size - (childEntry.exists ? 1 : 0);
      if (childEntry.children.length === 0) built.direct.push(...subtree(child));
      else if (inside >= options.minSize && level + 1 < levels) built.subs.push(descend(child, level + 1));
      else built.direct.push(...subtree(child));
    }
    return built;
  };
  /** A folder that only exists as the ancestor of its content, with a single part, is skipped over. */
  const descend = (id: string, level: number): Built => {
    let current = id;
    for (let hops = 0; hops < MAX_LEVELS; hops++) {
      const entry = tree.get(current);
      if (!entry || entry.exists || entry.children.length !== 1) break;
      const only = tree.get(entry.children[0]);
      if (!only || only.children.length === 0) break;
      current = entry.children[0];
    }
    return make(current, level);
  };

  const top: Built = roots.length === 1 ? descend(roots[0], 0) : { ...make(ROOT, 0), id: ROOT };
  if (roots.length !== 1) {
    top.direct = [];
    for (const root of roots) {
      const entry = tree.get(root);
      if (entry && entry.children.length === 0) top.direct.push(...subtree(root));
      else if (entry && entry.size - (entry.exists ? 1 : 0) >= options.minSize) top.subs.push(descend(root, 1));
      else top.direct.push(...subtree(root));
    }
  }

  splitByFlow(top, links);

  // which cluster each node sits in, and the chain of clusters holding it, for the weights between neighbours
  const clusterOf = new Map<string, string>();
  const parentOf = new Map<string, string | null>();
  const register = (built: Built, parent: string | null) => {
    parentOf.set(built.id, parent);
    for (const id of built.direct) clusterOf.set(id, built.id);
    for (const sub of built.subs) register(sub, built.id);
  };
  register(top, null);
  const uses = neighbourWeights(links, clusterOf, parentOf);

  size(top, options, uses);

  const clusters: SolarCluster[] = [];
  const systems: SphereSystem[] = [];
  place(top, null, ORIGIN, 0, options, clusters, systems);
  return { clusters, systems, clusterOf };
}

/**
 * A cluster with a great many nodes of its own mixes what uses and what is used: its nodes are put in two sub-clusters,
 * the ones that use more than they are used and the others, which then stand side by side along the reading direction.
 */
function splitByFlow(built: Built, links: readonly NodeLink[]): void {
  built.subs.forEach((sub) => splitByFlow(sub, links));
  if (built.direct.length < FLOW_SPLIT_FROM) return;
  const balance = new Map<string, number>(built.direct.map((id) => [id, 0]));
  const settle = (id: string, change: number) => {
    const known = balance.get(id);
    if (known !== undefined) balance.set(id, known + change);
  };
  for (const { source, target, weight } of links) {
    if (source === target) continue;
    settle(source, weight);
    settle(target, -weight);
  }
  const users = built.direct.filter((id) => balance.get(id)! > 0);
  const used = built.direct.filter((id) => balance.get(id)! <= 0);
  if (Math.min(users.length, used.length) < built.direct.length * FLOW_SPLIT_SHARE) return;
  const side = (key: string, name: string, direct: string[]): Built => ({ id: `${built.id}\u0000${key}`, name, direct, subs: [], layers: [], reach: 0, radius: 0, offsets: new Map() });
  built.subs.push(side('users', 'users', users), side('used', 'used', used));
  built.direct = [];
}

/**
 * Radii from the inside out. The sub-clusters are packed together; the nodes of the cluster itself sit on 1 to `depth`
 * concentric spheres, either at the middle with the sub-clusters around them (the nodes then stay close to what they
 * use), or around the sub-clusters when that makes a much smaller sphere. A cluster is never much bigger than what
 * it holds, however deep the hierarchy goes.
 */
function size(built: Built, options: SolarOptions, uses: Uses): void {
  built.subs.forEach((sub) => size(sub, options, uses));
  // the clusters side by side are kept in a plane at every level, each one still a sphere holding its sub-clusters
  const flat = isFlat(options.flatOverrides, built.id, options.flat ?? false);
  const margin = options.unit * MARGIN;
  const discs = built.subs.map((sub) => ({ id: sub.id, radius: sub.radius }));
  const gap = roomBetween(discs.map((disc) => disc.radius), options.gap, options.unit);
  const pull = uses.pull.get(built.id) ?? new Map<string, number>();
  const flow = uses.flow.get(built.id);
  const direct = built.direct.length;
  const { reach, core, spread } = direct > 0 && options.roomOf ? options.roomOf(built.direct) : POINTS;
  const layered = { ...options, reach, ...(spread ? { spread } : {}) };
  const extent = (layers: readonly number[]) => (layers.length > 0 ? layers[layers.length - 1] + outerReach(layers, reach) : 0);

  if (discs.length === 0) {
    built.layers = ownLayers(direct, core, layered);
    built.reach = outerReach(built.layers, reach);
    built.radius = extent(built.layers) + margin;
    return;
  }
  if (direct === 0) {
    const packed = packSpheres(discs, pull, gap, 0, flat, flow);
    built.subs.forEach((sub) => built.offsets.set(sub.id, packed.centers.get(sub.id) ?? ORIGIN));
    built.radius = packed.radius + margin;
    return;
  }

  const centre = ownLayers(direct, core, layered);
  const sun = extent(centre) + margin;
  const around = packSpheres(discs, pull, gap, sun, flat, flow);
  const outside = packSpheres(discs, pull, gap, 0, flat, flow);
  const outer = ownLayers(direct, Math.max(outside.radius, core), layered);
  const radiusAround = Math.max(sun, around.radius) + margin;
  const radiusOutside = extent(outer) + margin;

  const atTheMiddle = radiusAround <= radiusOutside * SUN_TOLERANCE;
  const packed = atTheMiddle ? around : outside;
  built.subs.forEach((sub) => built.offsets.set(sub.id, packed.centers.get(sub.id) ?? ORIGIN));
  built.layers = atTheMiddle ? centre : outer;
  built.reach = outerReach(built.layers, reach);
  built.radius = atTheMiddle ? radiusAround : radiusOutside;
}

function place(built: Built, parent: string | null, center: Point, depth: number, options: SolarOptions, clusters: SolarCluster[], systems: SphereSystem[]): void {
  clusters.push({ id: built.id, parent, depth, center, radius: built.radius, ...(built.name === undefined ? {} : { name: built.name }) });
  if (built.direct.length > 0) systems.push({ id: built.id, center, radii: built.layers, nodeCount: built.direct.length, ...(built.reach > 0 ? { reach: built.reach } : {}) });
  for (const sub of built.subs) {
    const offset = built.offsets.get(sub.id) ?? ORIGIN;
    place(sub, built.id, { x: center.x + offset.x, y: center.y + offset.y, z: center.z + offset.z }, depth + 1, options, clusters, systems);
  }
}

/** How much the sub-clusters of each cluster use one another: as pairs (`pull`), and one way or the other (`flow`, by `directedKey`). */
interface Uses {
  pull: Map<string, Map<string, number>>;
  flow: Map<string, Map<string, number>>;
}

/** For each cluster, how much its sub-clusters use one another: by the cluster, then the pair of sub-clusters. */
function neighbourWeights(
  links: Iterable<NodeLink>,
  clusterOf: ReadonlyMap<string, string>,
  parentOf: ReadonlyMap<string, string | null>,
): Uses {
  const chain = (id: string): string[] => {
    const found: string[] = [];
    for (let current: string | null = id; current !== null && found.length < MAX_LEVELS * 2; current = parentOf.get(current) ?? null) found.unshift(current);
    return found;
  };
  const chains = new Map<string, string[]>();
  const chainOf = (id: string) => chains.get(id) ?? chains.set(id, chain(id)).get(id)!;

  const pull = new Map<string, Map<string, number>>();
  const flow = new Map<string, Map<string, number>>();
  const add = (all: Map<string, Map<string, number>>, parent: string, key: string, weight: number) => {
    const pairs = all.get(parent) ?? all.set(parent, new Map()).get(parent)!;
    pairs.set(key, (pairs.get(key) ?? 0) + weight);
  };
  for (const { source, target, weight } of links) {
    const from = clusterOf.get(source);
    const to = clusterOf.get(target);
    if (from === undefined || to === undefined || from === to) continue;
    const a = chainOf(from);
    const b = chainOf(to);
    let k = 0;
    while (k < a.length && k < b.length && a[k] === b[k]) k++;
    if (k === 0 || k >= a.length || k >= b.length) continue;
    const parent = a[k - 1];
    add(pull, parent, pairKey(a[k], b[k]), weight);
    add(flow, parent, directedKey(a[k], b[k]), weight);
  }
  return { pull, flow };
}

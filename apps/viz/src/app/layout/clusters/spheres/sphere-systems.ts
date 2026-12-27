import type { Point } from '../operations/cluster-bounds';
import type { GraphNode } from '../../../graph/model/graph-node';
import { MARGIN, POINTS, type SystemRoom, outerReach, ownLayers } from './layers';
import { packSpheres } from './system-pack';

/** A set of concentric spheres around a centre: where the nodes of one sub-project, or of one cluster, live. */
export interface SphereSystem {
  /** The sub-project or the cluster, `null` for the nodes that belong to none. */
  id: string | null;
  center: Point;
  /** Radii of the spheres, innermost first. */
  radii: number[];
  nodeCount: number;
  /** How far its widest outermost node (a card) reaches beyond the last sphere, none for points. */
  reach?: number;
}

/** Where the nodes of a system stop, their cards included. */
export const outerRadius = (system: SphereSystem): number => (system.radii[system.radii.length - 1] ?? 0) + (system.reach ?? 0);

/** The sub-project a node belongs to (the `project` attribute of the parser), null for none. */
export const projectOf = (node: GraphNode): string | null => node.read<string>('project');

/** What gets spheres of its own. */
export type SystemsBy = 'auto' | 'whole' | 'hierarchy' | 'project' | 'cluster';

/** What really got spheres of its own, `auto` having chosen. */
export type SystemsKind = 'whole' | 'hierarchy' | 'project' | 'cluster';

export interface SystemOptions {
  /** Number of concentric spheres of each system. */
  depth: number;
  /** Radius of a node: a system of n nodes gets spheres sized by √n of it. */
  unit: number;
  /** Room left between two systems. */
  gap: number;
  /** Every system gets `depth` spheres, whatever its size. */
  fixedLayers?: boolean;
  /** Room around the nodes inside a system, as a multiple of the tightest one. */
  spacing?: number;
  /** `ring`: side by side on a ring; `sphere`: on a global sphere, related ones close (with the weight of each pair). */
  arrangement?: 'ring' | { weights: ReadonlyMap<string, number>; flow?: ReadonlyMap<string, number> };
  /** The centres of the systems are kept in one plane. */
  flat?: boolean;
  /** The room of the nodes of each system beyond their number; points without. */
  roomOf?: (id: string | null) => SystemRoom;
}

/**
 * One system of spheres per sub-project or cluster, side by side: on a ring (sub-projects), or packed tightly around
 * the nodes that belong to none, which sit at the origin, the related ones close (clusters). Without at least two
 * of them there is a single system at the origin.
 */
export function buildSystems(counts: ReadonlyMap<string | null, number>, { depth, unit, gap, fixedLayers, spacing, arrangement = 'ring', flat = false, roomOf = () => POINTS }: SystemOptions): SphereSystem[] {
  const origin = { x: 0, y: 0, z: 0 };
  const make = (id: string | null, count: number, center: Point, { reach, core, spread } = roomOf(id)): SphereSystem => {
    const radii = ownLayers(count, core, { depth, unit, fixedLayers, spacing, reach, ...(spread ? { spread } : {}) });
    const beyond = outerReach(radii, reach);
    return { id, center, radii, nodeCount: count, ...(beyond > 0 ? { reach: beyond } : {}) };
  };
  const reach = (entry: SphereSystem): number => outerRadius(entry) + unit * MARGIN;

  const named = [...counts].filter(([id]) => id !== null) as [string, number][];
  if (named.length < 2) {
    const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
    const rooms = [...counts.keys()].map(roomOf);
    const reach = (layer: number, layers: number) => Math.max(...rooms.map((room) => room.reach(layer, layers)));
    return [make(null, total, origin, { reach, core: Math.max(...rooms.map((room) => room.core)), spread: (layer: number, layers: number) => rooms.reduce((sum, room) => sum + (room.spread?.(layer, layers) ?? 0), 0) })];
  }

  named.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const shared = counts.get(null) ?? 0;
  const centre = shared > 0 ? make(null, shared, origin) : null;
  const sizes = named.map(([id, count]) => reach(make(id, count, origin)));

  if (arrangement !== 'ring') {
    const packed = packSpheres(
      named.map(([id], index) => ({ id, radius: sizes[index] })),
      arrangement.weights,
      gap,
      centre ? reach(centre) : 0,
      flat,
      arrangement.flow,
    );
    const placed = named.map(([id, count]) => make(id, count, packed.centers.get(id) ?? origin));
    return centre ? [centre, ...placed] : placed;
  }

  // the ring must clear two neighbours and, when there is one, the system in the middle
  const step = 2 * Math.sin(Math.PI / named.length);
  const apart = sizes.map((size, index) => (size + sizes[(index + 1) % sizes.length] + gap) / step);
  const clearing = centre ? sizes.map((size) => reach(centre) + size + gap) : [];
  const ring = Math.max(...apart, ...clearing);

  const ringed = named.map(([id, count], index) => {
    const angle = (2 * Math.PI * index) / named.length;
    return make(id, count, { x: ring * Math.cos(angle), y: ring * Math.sin(angle), z: 0 });
  });
  return centre ? [centre, ...ringed] : ringed;
}

/** `count` values from `from` to `to`, evenly spaced. */
export function regularIntervals(count: number, from: number, to: number): number[] {
  if (count <= 1) return [from];
  const step = (to - from) / (count - 1);
  return Array.from({ length: count }, (_, i) => from + i * step);
}

/** How many nodes each system has, given the system each node belongs to (`null` for none). */
export function countSystems(nodes: readonly GraphNode[], keyOf: (node: GraphNode) => string | null = projectOf): Map<string | null, number> {
  const counts = new Map<string | null, number>();
  for (const node of nodes) {
    const id = keyOf(node);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/** How many nodes each sub-project has. */
export const countProjects = (nodes: readonly GraphNode[]): Map<string | null, number> => countSystems(nodes, projectOf);

/** The system each node lives in; the lone system when the nodes are not told apart. */
export function systemLookup(
  systems: readonly SphereSystem[],
  keyOf: (node: GraphNode) => string | null = projectOf,
): (node: GraphNode) => SphereSystem | undefined {
  const byId = new Map(systems.map((entry) => [entry.id, entry] as const));
  const lone = systems.length === 1 ? systems[0] : undefined;
  return (node) => lone ?? byId.get(keyOf(node)) ?? byId.get(null);
}

/** The name of a system over its spheres: the tail of a dotted name, `cluster 3` for a number. */
export const systemLabel = (id: string | null): string => (id === null ? 'shared' : /^c?\d+$/.test(id) ? `cluster ${id.replace(/^c/, '')}` : id.split('.').slice(-2).join('.'));

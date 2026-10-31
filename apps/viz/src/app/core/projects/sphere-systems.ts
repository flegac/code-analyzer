import type { Point } from '../cluster/cluster-bounds';
import type { GraphNode } from '../graph/graph-node';

/** A set of concentric spheres around a centre: where the nodes of one sub-project live. */
export interface SphereSystem {
  /** The sub-project, `null` for the nodes that belong to none. */
  id: string | null;
  center: Point;
  /** Radii of the spheres, innermost first. */
  radii: number[];
  nodeCount: number;
}

export const outerRadius = (system: SphereSystem): number => system.radii[system.radii.length - 1];

/** The sub-project a node belongs to (the `project` attribute of the parser), null for none. */
export const projectOf = (node: GraphNode): string | null => node.read<string>('project');

export interface SystemOptions {
  /** Number of concentric spheres of each system. */
  depth: number;
  /** Radius of a node: a system of n nodes gets spheres sized by √n of it. */
  unit: number;
  /** Room left between two systems. */
  gap: number;
}

/**
 * One system of spheres per sub-project, side by side: on a ring around the nodes that belong to none, which
 * sit at the origin. Without at least two sub-projects there is a single system at the origin.
 */
export function buildSystems(counts: ReadonlyMap<string | null, number>, { depth, unit, gap }: SystemOptions): SphereSystem[] {
  const named = [...counts].filter(([id]) => id !== null) as [string, number][];
  if (named.length < 2) {
    const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
    return [system(null, total, { x: 0, y: 0, z: 0 }, depth, unit)];
  }

  named.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const shared = counts.get(null) ?? 0;
  const centre = shared > 0 ? system(null, shared, { x: 0, y: 0, z: 0 }, depth, unit) : null;
  const sizes = named.map(([, count]) => outerRadius(system(null, count, { x: 0, y: 0, z: 0 }, depth, unit)));

  // the ring must clear two neighbours and, when there is one, the system in the middle
  const step = 2 * Math.sin(Math.PI / named.length);
  const apart = sizes.map((size, index) => (size + sizes[(index + 1) % sizes.length] + gap) / step);
  const clearing = centre ? sizes.map((size) => outerRadius(centre) + size + gap) : [];
  const ring = Math.max(...apart, ...clearing);

  const ringed = named.map(([id, count], index) => {
    const angle = (2 * Math.PI * index) / named.length;
    return system(id, count, { x: ring * Math.cos(angle), y: 0, z: ring * Math.sin(angle) }, depth, unit);
  });
  return centre ? [centre, ...ringed] : ringed;
}

function system(id: string | null, nodeCount: number, center: Point, depth: number, unit: number): SphereSystem {
  const radius = Math.sqrt(Math.max(nodeCount, 1)) * unit;
  return { id, center, radii: regularIntervals(depth, radius, 2 * radius), nodeCount };
}

/** `count` values from `from` to `to`, evenly spaced. */
export function regularIntervals(count: number, from: number, to: number): number[] {
  if (count <= 1) return [from];
  const step = (to - from) / (count - 1);
  return Array.from({ length: count }, (_, i) => from + i * step);
}

/** How many nodes each sub-project has. */
export function countProjects(nodes: readonly GraphNode[]): Map<string | null, number> {
  const counts = new Map<string | null, number>();
  for (const node of nodes) {
    const id = projectOf(node);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/** The system each node lives in; the lone system when the sub-projects are not told apart. */
export function systemLookup(systems: readonly SphereSystem[]): (node: GraphNode) => SphereSystem | undefined {
  const byId = new Map(systems.map((entry) => [entry.id, entry] as const));
  const lone = systems.length === 1 ? systems[0] : undefined;
  return (node) => lone ?? byId.get(projectOf(node)) ?? byId.get(null);
}

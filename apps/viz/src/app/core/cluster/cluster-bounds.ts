import type { GraphNode } from '../graph/graph-node';

export type ClusterKey = string | number;

export interface Point {
  x: number;
  y: number;
  z: number;
}

/** A cluster as a thing of the scene: the centre of its nodes and a sphere holding them all. */
export interface ClusterBounds {
  /** Identifies the cluster in the scene: its group, and its sphere when the spheres split it. */
  key: string;
  group: ClusterKey;
  /** The sphere of the layout (1 = innermost) the nodes sit on, when the spheres split the clusters. */
  layer: number | null;
  size: number;
  /** Ids of the nodes inside. */
  members: string[];
  center: Point;
  radius: number;
  /** A name made of the words that dominate the cluster, for the groups that only have a number. */
  name?: string;
  /** The sub-project the cluster is in, when its group is found in several: a cluster never spans two projects. */
  project?: string;
}

/** Fewer nodes than this inside a group make it a mere folder, not a cluster worth drawing. */
export const DEFAULT_MIN_SIZE = 4;

/** Room left around the nodes of a cluster. */
const MARGIN = 1.15;

export interface ClusterOptions {
  /** A group with fewer nodes inside it than this (not counting the node naming the group) is no cluster. */
  minSize?: number;
  /** The concentric spheres a node sits on: a cluster is then one per sphere it has nodes on. */
  spheresOf?: (node: GraphNode) => { center: Point; radii: readonly number[] } | undefined;
}

/** The clusters of at least `minSize` positioned nodes; nodes without a cluster belong to none. */
export function clusterBounds(nodes: readonly GraphNode[], { minSize = DEFAULT_MIN_SIZE, spheresOf }: ClusterOptions = {}): ClusterBounds[] {
  // a group found in several sub-projects (the nodes linked to nothing, a folder name) is one cluster in each, never one around them all
  const projectsOf = new Map<ClusterKey, Set<string>>();
  for (const node of nodes) {
    const group = node.read<ClusterKey>('group');
    const project = node.read<string>('project');
    if (group === null || project === null) continue;
    projectsOf.set(group, (projectsOf.get(group) ?? new Set()).add(project));
  }
  const groups = new Map<string, { group: ClusterKey; layer: number | null; project?: string; members: GraphNode[] }>();
  for (const node of nodes) {
    const group = node.read<ClusterKey>('group');
    if (group === null || !Number.isFinite(node.x + node.y + node.z)) continue;
    const spheres = spheresOf?.(node);
    const layer = spheres ? layerOf(node, spheres) : null;
    const project = (projectsOf.get(group)?.size ?? 0) > 1 ? (node.read<string>('project') ?? '') : undefined;
    const key = [String(group), ...(layer === null ? [] : [String(layer)]), ...(project === undefined ? [] : [`@${project}`])].join('\u0000');
    const entry = groups.get(key);
    if (entry) entry.members.push(node);
    else groups.set(key, { group, layer, project, members: [node] });
  }

  const bounds: ClusterBounds[] = [];
  for (const [key, { group, layer, project, members }] of groups) {
    if (members.filter((member) => member.id !== String(group)).length < minSize) continue;
    const center = centroid(members);
    const radius = Math.max(...members.map((node) => Math.hypot(node.x - center.x, node.y - center.y, node.z - center.z) + (node.read<number>('radius') ?? 0)));
    bounds.push({ key, group, layer, size: members.length, members: members.map((member) => member.id), center, radius: radius * MARGIN, ...(project === undefined ? {} : { project }) });
  }
  return bounds;
}

/** A box a sphere must stay in, such as a project block. */
export interface Room {
  center: Point;
  width: number;
  height: number;
  depth: number;
}

/**
 * Keeps every sphere inside the block its middle is in: a cluster never reaches past its project. A sphere whose middle
 * is in no block, or that already fits, is left as it is.
 */
export function fitInRooms(bounds: readonly ClusterBounds[], rooms: readonly Room[]): ClusterBounds[] {
  if (rooms.length === 0) return [...bounds];
  return bounds.map((cluster) => {
    const room = rooms.find(
      ({ center, width, height }) => Math.abs(cluster.center.x - center.x) <= width / 2 && Math.abs(cluster.center.y - center.y) <= height / 2,
    );
    if (!room) return cluster;
    const reach = Math.min(
      room.width / 2 - Math.abs(cluster.center.x - room.center.x),
      room.height / 2 - Math.abs(cluster.center.y - room.center.y),
      room.depth / 2 - Math.abs(cluster.center.z - room.center.z),
    );
    return reach >= cluster.radius ? cluster : { ...cluster, radius: Math.max(reach, 0) };
  });
}

/** The sphere (1 = innermost) of its system a node is closest to, null without spheres. */
function layerOf(node: GraphNode, { center, radii }: { center: Point; radii: readonly number[] }): number | null {
  if (radii.length === 0) return null;
  const distance = Math.hypot(node.x - center.x, node.y - center.y, node.z - center.z);
  let nearest = 0;
  radii.forEach((radius, index) => {
    if (Math.abs(radius - distance) < Math.abs(radii[nearest] - distance)) nearest = index;
  });
  return nearest + 1;
}

function centroid(nodes: readonly GraphNode[]): Point {
  const sum = { x: 0, y: 0, z: 0 };
  for (const node of nodes) {
    sum.x += node.x;
    sum.y += node.y;
    sum.z += node.z;
  }
  return { x: sum.x / nodes.length, y: sum.y / nodes.length, z: sum.z / nodes.length };
}

/** Of the clusters a ray goes through, the smallest: it is the most specific thing under the pointer. */
export function smallestHit(hits: readonly ClusterBounds[]): ClusterBounds | null {
  return hits.reduce<ClusterBounds | null>((best, hit) => (best === null || hit.radius < best.radius ? hit : best), null);
}

const groupLabel = (group: ClusterKey): string => (isAnonymous(group) ? `cluster ${String(group).replace(/^c/, '')}` : String(group));

/** The tail of a dotted name, the part that tells clusters apart: `app.core.services` gives `core.services`. */
export const shortName = (name: string, segments = 2): string => name.split('.').slice(-segments).join('.');

/** A name short enough to float over the cluster; the sphere is added when the spheres split the cluster. */
export const clusterTitle = ({ group, layer, name: given, project }: Pick<ClusterBounds, 'group' | 'layer' | 'name' | 'project'>): string => {
  const base = given ?? (isAnonymous(group) ? `cluster ${String(group).replace(/^c/, '')}` : shortName(String(group)));
  const name = project ? `${base} (${project.split('/').pop()})` : base;
  return layer === null ? name : `${name} · ${layer}`;
};

export const clusterLabel = ({ group, layer, name }: Pick<ClusterBounds, 'group' | 'layer' | 'name'>): string => {
  const base = name ?? groupLabel(group);
  return layer === null ? base : `${base} · sphere ${layer}`;
};

/** True for a group that is only a number (the communities of the relations): its name is made from what is inside. */
export const isAnonymous = (group: ClusterKey): boolean => typeof group === 'number' || /^c?\d+$/.test(group);

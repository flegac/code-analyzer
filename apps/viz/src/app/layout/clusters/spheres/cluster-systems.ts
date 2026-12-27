import { DEFAULT_MIN_SIZE } from '../operations/cluster-bounds';
import { type NodeLink, clusterLinks, pairKey } from '../operations/cluster-links';
import type { GraphNode } from '../../../graph/model/graph-node';
import { directedKey } from './flow';

/** The clusters that get spheres of their own, and how related they are. */
export interface ClusterSystems {
  /** The cluster a node is in, null for the nodes of no cluster that counts. */
  keyOf: (node: GraphNode) => string | null;
  counts: Map<string | null, number>;
  /** Uses between two clusters, by `pairKey`. */
  weights: Map<string, number>;
  /** Uses from one cluster to another, by `directedKey`. */
  flow: Map<string, number>;
}

/** Most clusters given spheres of their own: past that the smallest ones share the middle. */
export const MAX_CLUSTER_SYSTEMS = 120;

/**
 * Which clusters have spheres of their own: those with at least `minSize` nodes inside (not counting the node naming
 * the group), the biggest `maxSystems` of them. The others are with the nodes of no cluster.
 */
export function clusterSystems(
  nodes: readonly GraphNode[],
  links: Iterable<NodeLink>,
  minSize = DEFAULT_MIN_SIZE,
  maxSystems = MAX_CLUSTER_SYSTEMS,
): ClusterSystems {
  const groups = new Map<string, GraphNode[]>();
  for (const node of nodes) {
    const group = node.read<string | number>('group');
    if (group === null) continue;
    const key = String(group);
    const members = groups.get(key);
    if (members) members.push(node);
    else groups.set(key, [node]);
  }

  const kept = [...groups]
    .filter(([key, members]) => members.filter((member) => member.id !== key).length >= minSize)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .slice(0, maxSystems);
  const clusterOf = new Map(kept.flatMap(([key, members]) => members.map((member) => [member.id, key] as const)));

  const counts = new Map<string | null, number>();
  for (const node of nodes) {
    const key = clusterOf.get(node.id) ?? null;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const weights = new Map<string, number>();
  const flow = new Map<string, number>();
  for (const pair of clusterLinks(links, clusterOf, Infinity)) {
    weights.set(pairKey(pair.from, pair.to), pair.forward + pair.backward);
    if (pair.forward > 0) flow.set(directedKey(pair.from, pair.to), pair.forward);
    if (pair.backward > 0) flow.set(directedKey(pair.to, pair.from), pair.backward);
  }

  return { keyOf: (node) => clusterOf.get(node.id) ?? null, counts, weights, flow };
}

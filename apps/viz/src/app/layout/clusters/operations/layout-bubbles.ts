import type { ClusterBounds } from './cluster-bounds';
import type { DrawnCluster, LayoutCluster } from './render-spheres';

/** A cluster of the layout is inside a group when its id is the group's or goes on from it. */
export const inGroup = (id: string, group: string): boolean => id === group || (id.startsWith(group) && '.:/\u0000'.includes(id.charAt(group.length)));

/**
 * A cluster drawn as a sphere around its nodes takes the sphere drawn for its cluster of the layout (`drawnClusters`):
 * the outermost one of the group that the clusters of its nodes are in (the layout may have skipped the folder named
 * after the group, or split it between projects: one sphere then for each). Nodes of the group laid out in no such
 * cluster (the node naming a folder, a stray node of another block) are left out of the sphere rather than stretch it
 * across the scene. A group the layout has no cluster for keeps the sphere measured around its nodes.
 */
export function snapToLayout<C extends LayoutCluster>(
  bounds: readonly ClusterBounds[],
  drawn: readonly DrawnCluster<C>[],
  clusterOf: (id: string) => DrawnCluster<C> | undefined,
): ClusterBounds[] {
  if (drawn.length === 0) return [...bounds];
  const byCluster = new Map(drawn.map((one) => [one.cluster, one]));
  const anchorOf = (id: string, group: string): DrawnCluster<C> | undefined => {
    let current = clusterOf(id);
    if (current === undefined || !inGroup(current.cluster.id, group)) return undefined;
    while (current.container !== null && inGroup(current.container.id, group)) current = byCluster.get(current.container)!;
    return current;
  };
  return bounds.flatMap((bound) => {
    if (bound.layer !== null) return [bound];
    const parts = new Map<DrawnCluster<C>, string[]>();
    for (const id of bound.members) {
      const anchor = anchorOf(id, String(bound.group));
      if (anchor) parts.set(anchor, [...(parts.get(anchor) ?? []), id]);
    }
    if (parts.size === 0) return [bound];
    return [...parts].map(([{ ball }, members], index) => ({
      ...bound,
      ...(parts.size > 1 ? { key: `${bound.key}\u0000#${index}` } : {}),
      size: members.length,
      members,
      center: ball.center,
      radius: ball.radius,
    }));
  });
}

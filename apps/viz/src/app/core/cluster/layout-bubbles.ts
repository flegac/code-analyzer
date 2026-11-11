import type { SolarCluster } from '../projects/solar-system';
import type { ClusterBounds, Point } from './cluster-bounds';

/** How far past the sphere of the layout a node may be for the sphere to still be taken as its own. */
const TOLERANCE = 1.02;

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * A cluster drawn as a sphere around its nodes takes the sphere the layout kept for it when the nodes are all still
 * in it. The spheres of the layout never overlap; one measured around the middle of the nodes may reach into its
 * neighbours, and is much bigger when a few nodes stand far from the others.
 */
export function snapToLayout(bounds: readonly ClusterBounds[], solar: readonly SolarCluster[], positions: ReadonlyMap<string, Point>): ClusterBounds[] {
  if (solar.length === 0) return [...bounds];
  const byId = new Map<string, SolarCluster[]>();
  for (const cluster of solar) byId.set(cluster.id, [...(byId.get(cluster.id) ?? []), cluster]);
  const holds = (cluster: SolarCluster, id: string): boolean => {
    const at = positions.get(id);
    return at !== undefined && distance(at, cluster.center) <= cluster.radius * TOLERANCE;
  };
  return bounds.flatMap((bound) => {
    const candidates = bound.layer === null ? (byId.get(String(bound.group)) ?? []) : [];
    const whole = candidates.find((cluster) => bound.members.every((id) => holds(cluster, id)));
    if (whole) return [{ ...bound, center: whole.center, radius: whole.radius }];
    // a name shared by clusters of several projects (a library) is one sphere in each, never one around them all
    if (candidates.length < 2) return [bound];
    return candidates.flatMap((cluster, index) => {
      const members = bound.members.filter((id) => holds(cluster, id));
      return members.length === 0 ? [] : [{ ...bound, key: `${bound.key}\u0000#${index}`, size: members.length, members, center: cluster.center, radius: cluster.radius }];
    });
  });
}

import type { SolarCluster } from '../projects/solar-system';
import type { ClusterBounds, Point } from './cluster-bounds';
import type { DrawnCluster } from './render-spheres';

/** How far past the sphere of the layout a node may be for the sphere to still be taken as its own. */
const TOLERANCE = 1.02;

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * A cluster drawn as a sphere around its nodes takes the sphere drawn for its cluster of the layout (`drawnClusters`)
 * when its nodes are all in that one's room: tight around them, and never meeting its siblings.
 */
export function snapToLayout(bounds: readonly ClusterBounds[], drawn: readonly DrawnCluster<SolarCluster>[], positions: ReadonlyMap<string, Point>): ClusterBounds[] {
  if (drawn.length === 0) return [...bounds];
  const byId = new Map<string, DrawnCluster<SolarCluster>[]>();
  for (const one of drawn) byId.set(one.cluster.id, [...(byId.get(one.cluster.id) ?? []), one]);
  const holds = ({ cluster }: DrawnCluster<SolarCluster>, id: string): boolean => {
    const at = positions.get(id);
    return at !== undefined && distance(at, cluster.center) <= cluster.radius * TOLERANCE;
  };
  const taking = (bound: ClusterBounds, { ball }: DrawnCluster<SolarCluster>): ClusterBounds => ({ ...bound, center: ball.center, radius: ball.radius });
  return bounds.flatMap((bound) => {
    const candidates = bound.layer === null ? (byId.get(String(bound.group)) ?? []) : [];
    const whole = candidates.find((one) => bound.members.every((id) => holds(one, id)));
    if (whole) return [taking(bound, whole)];
    // a name shared by clusters of several projects (a library) is one sphere in each, never one around them all
    if (candidates.length < 2) return [bound];
    return candidates.flatMap((one, index) => {
      const members = bound.members.filter((id) => holds(one, id));
      return members.length === 0 ? [] : [taking({ ...bound, key: `${bound.key}\u0000#${index}`, size: members.length, members }, one)];
    });
  });
}

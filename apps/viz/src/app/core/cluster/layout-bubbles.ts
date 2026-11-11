import type { SolarCluster } from '../projects/solar-system';
import { type ClusterBounds, type Point } from './cluster-bounds';
import { enclosingSphere } from './enclosing-sphere';

/** How far past the sphere of the layout a node may be for the sphere to still be taken as its own. */
const TOLERANCE = 1.02;
const CENTRES_TRIED = 16;

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * A cluster drawn as a sphere stays inside the sphere the layout kept for it when its nodes are all still in it. The
 * spheres of the layout never overlap, so neither do the ones inside them. The sphere is the smallest one around the
 * nodes that fits; the layout one is only taken when none does, as it carries the room of every level below and is
 * bigger than what the nodes fill.
 */
export function snapToLayout(bounds: readonly ClusterBounds[], solar: readonly SolarCluster[], positions: ReadonlyMap<string, Point>): ClusterBounds[] {
  if (solar.length === 0) return [...bounds];
  const byId = new Map<string, SolarCluster[]>();
  for (const cluster of solar) byId.set(cluster.id, [...(byId.get(cluster.id) ?? []), cluster]);
  const holds = (cluster: SolarCluster, id: string): boolean => {
    const at = positions.get(id);
    return at !== undefined && distance(at, cluster.center) <= cluster.radius * TOLERANCE;
  };
  const within = (bound: ClusterBounds, cluster: SolarCluster): ClusterBounds => ({ ...bound, ...(tightIn(bound, cluster, positions) ?? cluster) });
  return bounds.flatMap((bound) => {
    const candidates = bound.layer === null ? (byId.get(String(bound.group)) ?? []) : [];
    const whole = candidates.find((cluster) => bound.members.every((id) => holds(cluster, id)));
    if (whole) return [within(bound, whole)];
    // a name shared by clusters of several projects (a library) is one sphere in each, never one around them all
    if (candidates.length < 2) return [bound];
    return candidates.flatMap((cluster, index) => {
      const members = bound.members.filter((id) => holds(cluster, id));
      if (members.length === 0) return [];
      return [within({ ...bound, key: `${bound.key}\u0000#${index}`, size: members.length, members }, cluster)];
    });
  });
}

/**
 * The smallest sphere around the nodes that lies inside the layout one, found by moving its middle from the smallest
 * sphere around the nodes towards the middle of the layout one; none when the nodes do not fit even there.
 */
function tightIn(bound: ClusterBounds, cluster: SolarCluster, positions: ReadonlyMap<string, Point>): { center: Point; radius: number } | undefined {
  const points = bound.members.flatMap((id) => positions.get(id) ?? []);
  if (points.length === 0) return undefined;
  const nodeReach = Math.max(0, bound.radius - Math.max(...points.map((point) => distance(point, bound.center))));
  const best = enclosingSphere(points);
  let found: { center: Point; radius: number } | undefined;
  for (let step = 0; step <= CENTRES_TRIED; step++) {
    const share = step / CENTRES_TRIED;
    const center = {
      x: best.center.x + (cluster.center.x - best.center.x) * share,
      y: best.center.y + (cluster.center.y - best.center.y) * share,
      z: best.center.z + (cluster.center.z - best.center.z) * share,
    };
    const radius = Math.max(...points.map((point) => distance(point, center))) + nodeReach;
    if (distance(center, cluster.center) + radius <= cluster.radius && (found === undefined || radius < found.radius)) found = { center, radius };
  }
  return found;
}

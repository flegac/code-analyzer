import type { GraphNode } from '../../../graph/model/graph-node';
import type { SolarCluster } from './solar-system';
import type { SphereSystem } from './sphere-systems';
import type { Point } from '../operations/point';
import type { Ball } from '../operations/enclosing-sphere';
import { type DrawnCluster, drawnClusters } from '../operations/render-spheres';

/** While the nodes move, the spheres are worked out again at most this often. */
const REFRESH_MS = 400;

/** A cluster of the layout with the sphere it is drawn as. */
export type DrawnRegion = SolarCluster & { shown: boolean };

/** The spheres drawn for the clusters of the layout, worked out again when the layout changes or the nodes move. */
export class DrawnSpheres {
  private solar: readonly SolarCluster[] | null = null;
  private signature = Number.NaN;
  private at = -Infinity;
  private list: readonly DrawnCluster<SolarCluster>[] = [];
  private regionList: readonly DrawnRegion[] = [];
  private nodeCluster = new Map<string, DrawnCluster<SolarCluster>>();

  of(
    solar: readonly SolarCluster[],
    nodes: readonly GraphNode[],
    systemOf: (node: GraphNode) => SphereSystem | undefined,
    extentOf: (node: GraphNode) => number,
    now: number,
    apart = true,
    /** A cluster drawn as this sphere whatever its nodes: the one everything looked at stays in. */
    pin: { id: string; center: Point; radius: number } | null = null,
  ): readonly DrawnCluster<SolarCluster>[] {
    const signature = signatureOf(nodes);
    const fresh = solar === this.solar && (signature === this.signature || now - this.at < REFRESH_MS);
    if (fresh) return this.list;
    [this.solar, this.signature, this.at] = [solar, signature, now];
    const own = new Map<string, Ball[]>();
    const keyOfNode = new Map<string, string>();
    for (const node of nodes) {
      const system = systemOf(node);
      if (system?.id == null || !Number.isFinite(node.x + node.y + node.z)) continue;
      const radius = extentOf(node);
      const key = keyOf(system.id, system.center);
      keyOfNode.set(node.id, key);
      own.set(key, [...(own.get(key) ?? []), { center: { x: node.x, y: node.y, z: node.z }, radius }]);
    }
    this.list = drawnClusters(solar, (cluster) => own.get(keyOf(cluster.id, cluster.center)) ?? [], 0, apart).map((one) =>
      pin && one.cluster.id === pin.id ? { ...one, ball: { center: pin.center, radius: pin.radius } } : one,
    );
    const byKey = new Map(this.list.map((one) => [keyOf(one.cluster.id, one.cluster.center), one]));
    this.nodeCluster = new Map([...keyOfNode].flatMap(([id, key]) => (byKey.has(key) ? [[id, byKey.get(key)!] as const] : [])));
    this.regionList = this.list.map(({ cluster, ball, shown }) => ({ ...cluster, center: ball.center, radius: ball.radius, shown }));
    return this.list;
  }

  /** Has them worked out again at the next call, whatever the time since the last one. */
  invalidate(): void {
    this.at = -Infinity;
    this.signature = Number.NaN;
  }

  /** The cluster of the layout a node is laid out in, with its drawn sphere. */
  clusterOf(id: string): DrawnCluster<SolarCluster> | undefined {
    return this.nodeCluster.get(id);
  }

  /** The clusters of the layout as they are drawn, for the nested spheres; the same list until they change. */
  regions(): readonly DrawnRegion[] {
    return this.regionList;
  }
}

/** The sphere seen for each cluster: its own, or that of the one it is drawn as one with. */
export function seenBalls(regions: readonly DrawnRegion[]): ReadonlyMap<string, DrawnRegion> {
  const byId = new Map(regions.map((region) => [region.id, region]));
  return new Map(regions.map((region) => {
    let seen = region;
    while (!seen.shown && seen.parent !== null && byId.has(seen.parent)) seen = byId.get(seen.parent)!;
    return [region.id, seen] as const;
  }));
}

/** A cluster and the system of its own nodes share an id, unique within a project, and a middle. */
const keyOf = (id: string, { x, y, z }: Point): string => `${id}@${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;

function signatureOf(nodes: readonly GraphNode[]): number {
  let sum = 0;
  for (const node of nodes) sum += node.x + 3 * node.y + 7 * node.z;
  return Math.round(sum);
}

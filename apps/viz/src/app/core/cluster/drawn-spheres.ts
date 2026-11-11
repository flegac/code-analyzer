import type { GraphNode } from '../graph/graph-node';
import type { SolarCluster } from '../projects/solar-system';
import type { SphereSystem } from '../projects/sphere-systems';
import type { Point } from './cluster-bounds';
import type { Ball } from './enclosing-sphere';
import { type DrawnCluster, drawnClusters } from './render-spheres';

/** While the nodes move, the spheres are worked out again at most this often. */
const REFRESH_MS = 400;
/** Room past the farthest node, in node radii. */
const PAD = 0.5;

/** A cluster of the layout with the sphere it is drawn as. */
export type DrawnRegion = SolarCluster & { shown: boolean };

/** The spheres drawn for the clusters of the layout, worked out again when the layout changes or the nodes move. */
export class DrawnSpheres {
  private solar: readonly SolarCluster[] | null = null;
  private signature = Number.NaN;
  private at = -Infinity;
  private list: readonly DrawnCluster<SolarCluster>[] = [];
  private regionList: readonly DrawnRegion[] = [];

  of(solar: readonly SolarCluster[], nodes: readonly GraphNode[], systemOf: (node: GraphNode) => SphereSystem | undefined, now: number): readonly DrawnCluster<SolarCluster>[] {
    const signature = signatureOf(nodes);
    const fresh = solar === this.solar && (signature === this.signature || now - this.at < REFRESH_MS);
    if (fresh) return this.list;
    [this.solar, this.signature, this.at] = [solar, signature, now];
    const own = new Map<string, Ball[]>();
    let reach = 0;
    for (const node of nodes) {
      const system = systemOf(node);
      if (system?.id == null || !Number.isFinite(node.x + node.y + node.z)) continue;
      const radius = node.read<number>('radius') ?? 0;
      reach = Math.max(reach, radius);
      const key = keyOf(system.id, system.center);
      own.set(key, [...(own.get(key) ?? []), { center: { x: node.x, y: node.y, z: node.z }, radius }]);
    }
    this.list = drawnClusters(solar, (cluster) => own.get(keyOf(cluster.id, cluster.center)) ?? [], PAD * reach);
    this.regionList = this.list.map(({ cluster, ball, shown }) => ({ ...cluster, center: ball.center, radius: ball.radius, shown }));
    return this.list;
  }

  /** The clusters of the layout as they are drawn, for the nested spheres; the same list until they change. */
  regions(): readonly DrawnRegion[] {
    return this.regionList;
  }
}

/** A cluster and the system of its own nodes share an id, unique within a project, and a middle. */
const keyOf = (id: string, { x, y, z }: Point): string => `${id}@${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;

function signatureOf(nodes: readonly GraphNode[]): number {
  let sum = 0;
  for (const node of nodes) sum += node.x + 3 * node.y + 7 * node.z;
  return Math.round(sum);
}

import type { GraphNode } from '../../../graph/model/graph-node';
import { type ClusterStrategy, groupNodes } from '../../clusters/operations/cluster-strategy';

/** d3 force pulling together (or pushing apart) nodes of the same cluster so that they do not overlap. */
export function clusterForce(strategy: () => ClusterStrategy) {
  let nodes: GraphNode[] = [];

  const force = (alpha: number) => {
    for (const group of groupNodes(strategy(), nodes).values()) applyGroup(group, alpha);
  };
  force.initialize = (inputNodes: GraphNode[]) => {
    nodes = inputNodes;
  };
  return force;
}

function applyGroup(group: GraphNode[], alpha: number): void {
  const n = group.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = group[i];
      const b = group[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const distance = Math.hypot(dx, dy, dz);
      const minDistance = (a.read<number>('radius') ?? 0) + (b.read<number>('radius') ?? 0);
      const shift = (alpha / n) * ((minDistance - distance) / Math.max(distance, minDistance));

      b.x += dx * shift;
      b.y += dy * shift;
      b.z += dz * shift;
      a.x -= dx * shift;
      a.y -= dy * shift;
      a.z -= dz * shift;
    }
  }
}

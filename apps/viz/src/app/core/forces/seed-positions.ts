import type { GraphNode } from '../graph/graph-node';
import { fibonacciSphere } from '../projects/system-layout';
import type { SphereSystem } from '../projects/sphere-systems';
import { assignRadii } from './spherical-constraint-force';

/**
 * Puts nodes straight on the sphere the spherical constraint will keep them on, so that the simulation only has to
 * refine a layout that is already in place. Nodes of a sphere are spread evenly in the order of their ids, which keeps
 * the parts of one folder or file next to each other.
 */
export function seedPositions(
  nodes: readonly GraphNode[],
  systemOf: (node: GraphNode) => Pick<SphereSystem, 'center' | 'radii'>,
  layerOf: (node: GraphNode) => number,
): void {
  const bySystem = new Map<readonly number[], { center: SphereSystem['center']; members: GraphNode[] }>();
  for (const node of nodes) {
    const { center, radii } = systemOf(node);
    const group = bySystem.get(radii) ?? { center, members: [] };
    group.members.push(node);
    bySystem.set(radii, group);
  }

  for (const [radii, { center, members }] of bySystem) {
    const assigned = assignRadii(
      members.map((node) => ({ layer: layerOf(node), degree: node.readList('relation.in').length })),
      radii,
    );
    const onSphere = new Map<number, GraphNode[]>();
    members.forEach((node, index) => onSphere.set(assigned[index], [...(onSphere.get(assigned[index]) ?? []), node]));

    for (const [radius, sphere] of onSphere) {
      const ordered = [...sphere].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const points = fibonacciSphere(ordered.length);
      ordered.forEach((node, index) => {
        node.x = center.x + points[index].x * radius;
        node.y = center.y + points[index].y * radius;
        node.z = center.z + points[index].z * radius;
        node.vx = 0;
        node.vy = 0;
        node.vz = 0;
      });
    }
  }
}

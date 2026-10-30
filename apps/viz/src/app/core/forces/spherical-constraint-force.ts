import type { GraphNode } from '../graph/graph-node';

export type Fixer = (node: GraphNode, current: number, target: number, strength: number) => void;

export const Fixers = {
  soft: (node, current, target, strength) => {
    const factor = (strength * (target - current)) / current;
    node.x += node.x * factor;
    node.y += node.y * factor;
    node.z += node.z * factor;
  },
  hard: (node, current, target) => {
    const scale = target / current;
    node.x *= scale;
    node.y *= scale;
    node.z *= scale;
  },
} satisfies Record<string, Fixer>;

export interface SphericalOptions {
  radii: number[];
  power: number;
  fixer: Fixer;
}

/** d3 force keeping nodes on concentric spheres, the most connected nodes getting the innermost ones. */
export function sphericalConstraint({ radii, power, fixer }: SphericalOptions) {
  let nodes: GraphNode[] = [];
  let assigned: number[] = [];

  const force = (alpha: number) => {
    nodes.forEach((node, i) => {
      const radius = Math.hypot(node.x, node.y, node.z);
      if (radius === 0) {
        node.x = Math.random();
        node.y = Math.random();
        node.z = Math.random();
        return;
      }
      fixer(node, radius, assigned[i], power * alpha);
    });
  };
  force.initialize = (inputNodes: GraphNode[]) => {
    nodes = inputNodes;
    assigned = assignRadii(nodes, radii);
  };
  return force;
}

function assignRadii(nodes: GraphNode[], radii: number[]): number[] {
  const byInDegree = nodes
    .map((node, index) => ({ index, degree: node.readList('relation.in').length }))
    .sort((a, b) => b.degree - a.degree)
    .map(({ index }) => index);

  const total = radii.reduce((sum, r) => sum + r, 0);
  const layerCounts = radii.map((r) => Math.round((r / total) * nodes.length));
  const largestLayer = radii.indexOf(Math.max(...radii));
  layerCounts[largestLayer] += nodes.length - layerCounts.reduce((sum, c) => sum + c, 0);

  const assigned = new Array<number>(nodes.length).fill(radii[radii.length - 1]);
  let cursor = 0;
  radii.forEach((radius, layer) => {
    for (let i = 0; i < layerCounts[layer] && cursor < byInDegree.length; i++, cursor++) {
      assigned[byInDegree[cursor]] = radius;
    }
  });
  return assigned;
}

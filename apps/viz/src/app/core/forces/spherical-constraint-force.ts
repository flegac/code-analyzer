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
  /** The sphere (1 = innermost) a node is bound to, 0 for none. */
  layerOf: (node: GraphNode) => number;
}

/**
 * d3 force keeping nodes on concentric spheres. A node bound to a sphere stays on it; the others are
 * shared among the spheres, the most connected nodes getting the innermost ones.
 */
export function sphericalConstraint({ radii, power, fixer, layerOf }: SphericalOptions) {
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
    assigned = assignRadii(
      nodes.map((node) => ({ layer: layerOf(node), degree: node.readList('relation.in').length })),
      radii,
    );
  };
  return force;
}

export interface LayerInput {
  /** The sphere the node is bound to (1 = innermost), 0 when it is free. */
  layer: number;
  degree: number;
}

/** The radius each node must have. */
export function assignRadii(inputs: readonly LayerInput[], radii: readonly number[]): number[] {
  const assigned = new Array<number>(inputs.length).fill(radii[radii.length - 1]);
  const free: number[] = [];
  inputs.forEach((input, index) => {
    if (input.layer >= 1) assigned[index] = radii[Math.min(input.layer, radii.length) - 1];
    else free.push(index);
  });

  const byDegree = free.sort((a, b) => inputs[b].degree - inputs[a].degree);
  const total = radii.reduce((sum, r) => sum + r, 0);
  const layerCounts = radii.map((r) => Math.round((r / total) * byDegree.length));
  const largestLayer = radii.indexOf(Math.max(...radii));
  layerCounts[largestLayer] += byDegree.length - layerCounts.reduce((sum, c) => sum + c, 0);

  let cursor = 0;
  radii.forEach((radius, layer) => {
    for (let i = 0; i < layerCounts[layer] && cursor < byDegree.length; i++, cursor++) {
      assigned[byDegree[cursor]] = radius;
    }
  });
  return assigned;
}

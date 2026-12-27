import type { Point } from '../../clusters/operations/cluster-bounds';
import type { GraphNode } from '../../../graph/model/graph-node';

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
    keepOnSphere(node, target);
  },
} satisfies Record<string, Fixer>;

/**
 * Takes the radial part out of the velocity: the simulation moves a node by its velocity right after
 * the forces, which would otherwise carry it off its sphere (far off while the simulation is still hot).
 */
function keepOnSphere(node: GraphNode, radius: number): void {
  const { vx, vy, vz } = node;
  if (vx === undefined || vy === undefined || vz === undefined || radius === 0) return;
  const outward = (vx * node.x + vy * node.y + vz * node.z) / (radius * radius);
  node.vx = vx - outward * node.x;
  node.vy = vy - outward * node.y;
  node.vz = vz - outward * node.z;
}

export interface SphericalOptions {
  /** The spheres a node lives on: the ones around the centre of its sub-project. */
  systemOf: (node: GraphNode) => { center: Point; radii: readonly number[] };
  power: number;
  fixer: Fixer;
  /** The sphere (1 = innermost) a node is bound to, 0 for none. */
  layerOf: (node: GraphNode) => number;
}

/**
 * d3 force keeping nodes on concentric spheres, each sub-project having its own around its own centre.
 * A node bound to a sphere stays on it; the others are shared among the spheres of their system, the most
 * connected nodes getting the innermost ones.
 */
export function sphericalConstraint({ systemOf, power, fixer, layerOf }: SphericalOptions) {
  let nodes: GraphNode[] = [];
  let assigned: number[] = [];
  let centers: Point[] = [];

  const force = (alpha: number) => {
    nodes.forEach((node, i) => {
      const { x, y, z } = centers[i];
      node.x -= x;
      node.y -= y;
      node.z -= z;
      const radius = Math.hypot(node.x, node.y, node.z);
      if (radius === 0) {
        node.x = Math.random();
        node.y = Math.random();
        node.z = Math.random();
      } else {
        fixer(node, radius, assigned[i], power * alpha);
      }
      node.x += x;
      node.y += y;
      node.z += z;
    });
  };
  force.initialize = (inputNodes: GraphNode[]) => {
    nodes = inputNodes;
    assigned = new Array<number>(nodes.length).fill(0);
    centers = nodes.map((node) => systemOf(node).center);

    const members = new Map<readonly number[], number[]>();
    nodes.forEach((node, index) => {
      const { radii } = systemOf(node);
      const list = members.get(radii);
      if (list) list.push(index);
      else members.set(radii, [index]);
    });
    for (const [radii, indices] of members) {
      const radiiOfSystem = assignRadii(
        indices.map((index) => ({ layer: layerOf(nodes[index]), degree: nodes[index].readList('relation.in').length })),
        radii,
      );
      indices.forEach((index, position) => (assigned[index] = radiiOfSystem[position]));
    }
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

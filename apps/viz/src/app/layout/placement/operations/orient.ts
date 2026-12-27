import type { GraphNode } from '../../../graph/model/graph-node';
import { type SphereSystem, outerRadius } from '../../clusters/spheres/sphere-systems';

/** Where a kind of node stands in the height of its system, from the top (1) to the bottom (-1): the API on top, the data below. */
const HEIGHT_OF_KIND: Readonly<Record<string, number>> = {
  interface: 1,
  service: 0.5,
  function: 0.25,
  method: 0.25,
  field: -0.5,
  variable: -0.5,
  constant: -0.5,
  enum: -0.5,
};

/** How much of the radius of a system the kinds of node are spread over. */
const SPREAD = 0.4;
/** How much the nodes of a system are flattened first, so that the kinds stand apart. */
const FLATTEN = 0.6;

/**
 * Gives the nodes of every system a common orientation: whatever uses stands above, what is used (the data) under. The
 * nodes keep their order around the middle, they are only flattened and moved up or down according to their kind.
 */
export function orientVertically(nodes: readonly GraphNode[], systemOf: (node: GraphNode) => SphereSystem | undefined, skip: ReadonlySet<string>): void {
  for (const node of nodes) {
    if (skip.has(node.id)) continue;
    const system = systemOf(node);
    if (!system) continue;
    const height = HEIGHT_OF_KIND[node.read<string>('kind') ?? ''] ?? 0;
    node.y = system.center.y + (node.y - system.center.y) * FLATTEN + height * SPREAD * outerRadius(system);
  }
}

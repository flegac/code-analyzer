import type { GraphNode } from '../../../graph/model/graph-node';

/**
 * The sphere a node is bound to (1 = innermost, 0 when free): the one of its kind, and for what nothing uses the
 * outermost one, beyond all the others, where it stands apart from the code in use.
 */
export function layerOfNode(layerOf: Readonly<Record<string, number>>, node: GraphNode): number {
  const layer = layerOf[node.read<string>('kind') ?? ''] ?? 0;
  const outermost = Math.max(0, ...Object.values(layerOf)) + 1;
  return layer >= 1 && node.read<string>('problem') === 'unused' ? outermost : layer;
}

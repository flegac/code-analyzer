/** Share of the nodes shown at each step when a big graph appears piece by piece; the last step shows all of them. */
export const REVEAL_STEPS = [0.2, 0.5, 1] as const;

/** Graphs smaller than this appear at once: drawing them is quick. */
export const REVEAL_FROM = 600;

/**
 * The nodes in the order they appear: what holds the others (folders, then files, then their classes and members)
 * comes first, so that every part is there before what is inside it. Nodes at the same depth keep their order.
 */
export function revealOrder<T extends { id: string }>(nodes: readonly T[], depthOf: (id: string) => number): T[] {
  const depths = new Map(nodes.map((node) => [node.id, depthOf(node.id)] as const));
  return nodes
    .map((node, index) => ({ node, index }))
    .sort((a, b) => depths.get(a.node.id)! - depths.get(b.node.id)! || a.index - b.index)
    .map(({ node }) => node);
}

/** How many of `total` nodes are shown at `step`. */
export const revealCount = (total: number, step: number): number => Math.min(total, Math.ceil(total * REVEAL_STEPS[step]));

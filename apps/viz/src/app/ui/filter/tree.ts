export interface TreeNode {
  /** Dotted path from the root. */
  readonly path: string;
  readonly label: string;
  /** True when `path` is itself a graph node (not only a prefix of other nodes). */
  isNode: boolean;
  readonly children: TreeNode[];
}

export function buildTree(ids: readonly string[]): TreeNode[] {
  const roots: TreeNode[] = [];
  const byPath = new Map<string, TreeNode>();

  for (const id of ids) {
    const parts = id.split('.');
    parts.forEach((label, depth) => {
      const path = parts.slice(0, depth + 1).join('.');
      let node = byPath.get(path);
      if (!node) {
        node = { path, label, isNode: false, children: [] };
        byPath.set(path, node);
        (depth === 0 ? roots : byPath.get(parts.slice(0, depth).join('.'))!.children).push(node);
      }
      if (depth === parts.length - 1) node.isNode = true;
    });
  }
  return roots;
}

/** Ids of the graph nodes at or below `node`. */
export function nodeIds(node: TreeNode): string[] {
  return [...(node.isNode ? [node.path] : []), ...node.children.flatMap(nodeIds)];
}

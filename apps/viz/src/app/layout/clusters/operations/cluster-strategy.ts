import type { GraphNode } from '../../../graph/model/graph-node';

export interface ClusterStrategy {
  apply(node: GraphNode): string | number | null;
}

export function groupNodes(strategy: ClusterStrategy, nodes: readonly GraphNode[]): Map<string | number | null, GraphNode[]> {
  const groups = new Map<string | number | null, GraphNode[]>();
  for (const node of nodes) {
    const key = strategy.apply(node);
    const members = groups.get(key);
    if (members) members.push(node);
    else groups.set(key, [node]);
  }
  return groups;
}

export class DepthClusterStrategy implements ClusterStrategy {
  constructor(private readonly depth: number) {}

  apply(node: GraphNode): string {
    return node.id.split('.').slice(0, this.depth).join('.') || node.id;
  }
}

export class AttributeClusterStrategy implements ClusterStrategy {
  constructor(private readonly attribute: string) {}

  apply(node: GraphNode): string | number | null {
    return node.read<string | number>(this.attribute);
  }
}

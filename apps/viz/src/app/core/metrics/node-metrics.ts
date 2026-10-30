import type { GraphNode } from '../graph/graph-node';

export type MetricName = 'centrality' | 'cycles';

export interface NodeMetrics {
  readonly name: MetricName;
  valueOf(node: GraphNode): number;
}

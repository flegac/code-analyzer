import type { AdjacencyGraph } from '../../graph/model/graph.model';
import type { GraphNode } from '../../graph/model/graph-node';
import type { NodeMetrics } from './node-metrics';

export class ClosenessCentrality implements NodeMetrics {
  readonly name = 'centrality';
  private readonly scores = new Map<string, number>();

  constructor(graph: AdjacencyGraph) {
    for (const start of Object.keys(graph)) {
      const distances = [...bfsDistances(graph, start).values()];
      const sum = distances.reduce((total, distance) => total + distance, 0);
      this.scores.set(start, sum > 0 ? (distances.length - 1) / sum : 0);
    }
  }

  valueOf(node: GraphNode): number {
    return this.scores.get(node.id) ?? 0;
  }
}

function bfsDistances(graph: AdjacencyGraph, start: string): Map<string, number> {
  const distances = new Map([[start, 0]]);
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head];
    for (const neighbor of graph[current] ?? []) {
      if (distances.has(neighbor)) continue;
      distances.set(neighbor, distances.get(current)! + 1);
      queue.push(neighbor);
    }
  }
  return distances;
}

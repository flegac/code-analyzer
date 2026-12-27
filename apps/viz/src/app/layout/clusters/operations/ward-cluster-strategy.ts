import type { GraphNode } from '../../../graph/model/graph-node';
import type { ClusterStrategy } from './cluster-strategy';

/** Agglomerative clustering on the k-nearest-neighbour graph of the current node positions. */
export class WardClusterStrategy implements ClusterStrategy {
  private readonly groupById = new Map<string, number>();

  constructor(nodes: readonly GraphNode[], clusterCount = 5, neighbors = 10) {
    const partition = new WardClustering(nodes, clusterCount, neighbors).run();
    partition.forEach((group, groupId) => group.forEach((id) => this.groupById.set(id, groupId)));
  }

  apply(node: GraphNode): number | null {
    return this.groupById.get(node.id) ?? null;
  }
}

export class WardClustering {
  private readonly knn: Map<string, string[]>;
  private clusters: Set<string>[];
  private readonly costCache = new Map<string, number>();

  constructor(
    nodes: readonly GraphNode[],
    private readonly targetCount: number,
    neighbors: number,
  ) {
    this.knn = buildKnnGraph(nodes, neighbors);
    this.clusters = nodes.map((node) => new Set([node.id]));
  }

  run(): string[][] {
    while (this.clusters.length > this.targetCount) {
      const best = this.findBestMerge();
      if (!best) break;
      this.merge(...best);
    }
    return this.clusters.map((cluster) => [...cluster]);
  }

  private findBestMerge(): [number, number] | null {
    let minCost = Infinity;
    let best: [number, number] | null = null;
    for (let i = 0; i < this.clusters.length; i++) {
      for (let j = i + 1; j < this.clusters.length; j++) {
        const cost = this.mergeCost(i, j);
        if (cost < minCost) {
          minCost = cost;
          best = [i, j];
        }
      }
    }
    return best;
  }

  private mergeCost(i: number, j: number): number {
    const key = `${i}-${j}`;
    const cached = this.costCache.get(key);
    if (cached !== undefined) return cached;

    const [first, second] = [this.clusters[i], this.clusters[j]];
    const size = first.size + second.size;
    const density = (this.countEdges(first, second) + this.countEdges(second, first)) / (size * (size - 1));
    const cost = 1 - density;
    this.costCache.set(key, cost);
    return cost;
  }

  private countEdges(from: Set<string>, to: Set<string>): number {
    let edges = 0;
    for (const id of from) {
      for (const neighbor of this.knn.get(id) ?? []) if (to.has(neighbor)) edges++;
    }
    return edges;
  }

  private merge(i: number, j: number): void {
    const merged = new Set([...this.clusters[i], ...this.clusters[j]]);
    this.clusters = [...this.clusters.filter((_, index) => index !== i && index !== j), merged];
    this.costCache.clear();
  }
}

function buildKnnGraph(nodes: readonly GraphNode[], k: number): Map<string, string[]> {
  const distance = (a: GraphNode, b: GraphNode) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  return new Map(
    nodes.map((node) => [
      node.id,
      nodes
        .filter((other) => other !== node)
        .sort((a, b) => distance(node, a) - distance(node, b))
        .slice(0, k)
        .map((other) => other.id),
    ]),
  );
}

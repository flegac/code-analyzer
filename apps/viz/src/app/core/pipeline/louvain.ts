/**
 * Modularity maximisation (Louvain method) on a small weighted undirected graph.
 * Deterministic: nodes are visited in index order and ties go to the lowest community.
 * Mirrors `apps/code-transform/src/louvain.rs`.
 */
export class WeightedGraph {
  private readonly adjacency: [number, number][][];
  private readonly loops: number[];

  constructor(readonly size: number) {
    this.adjacency = Array.from({ length: size }, () => []);
    this.loops = new Array<number>(size).fill(0);
  }

  /** Adds an edge; calling it twice for the same pair adds the weights. */
  addEdge(a: number, b: number, weight: number): void {
    if (weight <= 0) return;
    if (a === b) {
      this.loops[a] += weight;
      return;
    }
    this.adjacency[a].push([b, weight]);
    this.adjacency[b].push([a, weight]);
  }

  private degree(node: number): number {
    return this.adjacency[node].reduce((sum, [, weight]) => sum + weight, 0) + 2 * this.loops[node];
  }

  private totalDegree(): number {
    let total = 0;
    for (let node = 0; node < this.size; node++) total += this.degree(node);
    return total;
  }

  /** Newman modularity of `partition` (community of each node), with a resolution `gamma`. */
  modularity(partition: readonly number[], gamma = 1): number {
    const total = this.totalDegree();
    if (total === 0) return 0;
    const communities = communityCount(partition);
    const inside = new Array<number>(communities).fill(0);
    const degree = new Array<number>(communities).fill(0);
    for (let node = 0; node < this.size; node++) {
      const community = partition[node];
      degree[community] += this.degree(node);
      inside[community] += 2 * this.loops[node];
      for (const [other, weight] of this.adjacency[node]) {
        if (partition[other] === community) inside[community] += weight;
      }
    }
    let quality = 0;
    for (let c = 0; c < communities; c++) quality += inside[c] / total - gamma * (degree[c] / total) ** 2;
    return quality;
  }

  /** Community of every node, numbered by order of first appearance. */
  communities(gamma = 1): number[] {
    let membership = Array.from({ length: this.size }, (_, node) => node);
    let level: WeightedGraph = this;
    for (;;) {
      const [moved, local] = level.localMoving(gamma);
      if (!moved) break;
      membership = membership.map((community) => local[community]);
      level = level.aggregate(local);
    }
    return renumber(membership);
  }

  private localMoving(gamma: number): [boolean, number[]] {
    const total = this.totalDegree();
    const community = Array.from({ length: this.size }, (_, node) => node);
    if (total === 0) return [false, community];

    const degree = community.map((node) => this.degree(node));
    const communityDegree = [...degree];
    let movedAny = false;

    for (let moved = true; moved; ) {
      moved = false;
      for (let node = 0; node < this.size; node++) {
        const current = community[node];
        const links = new Map<number, number>();
        for (const [other, weight] of this.adjacency[node]) {
          links.set(community[other], (links.get(community[other]) ?? 0) + weight);
        }

        communityDegree[current] -= degree[node];
        const gain = (target: number, link: number) => link - (gamma * communityDegree[target] * degree[node]) / total;
        let best: [number, number] = [current, gain(current, links.get(current) ?? 0)];
        for (const [target, link] of links) {
          const candidate = gain(target, link);
          const better = candidate > best[1] + 1e-12;
          const tied = candidate > best[1] - 1e-12 && target < best[0] && target !== current;
          if (better || tied) best = [target, candidate];
        }
        communityDegree[best[0]] += degree[node];
        if (best[0] !== current) {
          community[node] = best[0];
          moved = true;
          movedAny = true;
        }
      }
    }
    return [movedAny, renumber(community)];
  }

  private aggregate(partition: readonly number[]): WeightedGraph {
    const merged = new WeightedGraph(communityCount(partition));
    for (let node = 0; node < this.size; node++) {
      merged.loops[partition[node]] += this.loops[node];
      for (const [other, weight] of this.adjacency[node]) {
        if (node < other) merged.addEdge(partition[node], partition[other], weight);
      }
    }
    return merged;
  }
}

export function communityCount(partition: readonly number[]): number {
  return partition.reduce((max, community) => Math.max(max, community), -1) + 1;
}

/** Renumbers communities by order of first appearance. */
export function renumber(partition: readonly number[]): number[] {
  const seen = new Map<number, number>();
  return partition.map((community) => {
    let index = seen.get(community);
    if (index === undefined) {
      index = seen.size;
      seen.set(community, index);
    }
    return index;
  });
}

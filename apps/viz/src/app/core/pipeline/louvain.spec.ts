import { describe, expect, it } from 'vitest';

import { WeightedGraph } from './louvain';

describe('WeightedGraph.communities', () => {
  const twoTriangles = () => {
    const graph = new WeightedGraph(6);
    for (const [a, b] of [[0, 1], [1, 2], [0, 2], [3, 4], [4, 5], [3, 5]]) graph.addEdge(a, b, 1);
    graph.addEdge(2, 3, 0.1);
    return graph;
  };

  it('separates two dense groups', () => {
    const graph = twoTriangles();

    const partition = graph.communities();

    expect(partition).toEqual([0, 0, 0, 1, 1, 1]);
    expect(graph.modularity(partition)).toBeGreaterThan(graph.modularity([0, 0, 0, 0, 0, 0]));
  });

  it('splits further at a higher resolution', () => {
    const graph = new WeightedGraph(4);
    graph.addEdge(0, 1, 1);
    graph.addEdge(2, 3, 1);
    graph.addEdge(1, 2, 0.6);

    expect(Math.max(...graph.communities(1))).toBe(1);
    expect(Math.max(...graph.communities(4))).toBe(3);
  });

  it('leaves isolated nodes alone', () => {
    const graph = new WeightedGraph(3);
    graph.addEdge(0, 1, 1);

    expect(graph.communities()).toEqual([0, 0, 1]);
  });
});

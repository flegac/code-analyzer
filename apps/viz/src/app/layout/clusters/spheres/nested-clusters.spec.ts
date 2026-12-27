import { describe, expect, it } from 'vitest';

import { GraphNode } from '../../../graph/model/graph-node';
import { nestedClusters } from './nested-clusters';

const options = { depth: 2, unit: 2, gap: 6, minSize: 5, fixedLayers: false };

/** Two clusters of two sub-clusters of eight nodes each, and a few nodes in no cluster. */
function build() {
  const nodes: GraphNode[] = [];
  const group = new Map<string, [string, string] | null>();
  for (const cluster of ['c1', 'c2']) {
    for (const sub of ['s1', 's2']) {
      for (let index = 0; index < 8; index++) {
        const node = new GraphNode(`${cluster}.${sub}::n${index}`);
        nodes.push(node);
        group.set(node.id, [cluster, `${cluster}.${sub}`]);
      }
    }
  }
  for (let index = 0; index < 3; index++) {
    const node = new GraphNode(`free::n${index}`);
    nodes.push(node);
    group.set(node.id, null);
  }
  return { nodes, group };
}

describe('nestedClusters', () => {
  const { nodes, group } = build();
  const result = nestedClusters(nodes, (node) => group.get(node.id)?.[0] ?? null, (node) => group.get(node.id)?.[1] ?? null, [], options);

  it('makes a sphere for each cluster and one inside it for each sub-cluster', () => {
    const ids = result.clusters.map((cluster) => cluster.id);
    expect(ids).toEqual(expect.arrayContaining(['c1', 'c2', 'c1.c1_s1', 'c1.c1_s2', 'c2.c2_s1', 'c2.c2_s2']));
    const inner = result.clusters.find((cluster) => cluster.id === 'c1.c1_s1')!;
    const outer = result.clusters.find((cluster) => cluster.id === 'c1')!;
    expect(inner.parent).toBe('c1');
    expect(inner.radius).toBeLessThan(outer.radius);
  });

  it('puts every node in the system of its sub-cluster, those of no cluster apart', () => {
    expect(result.keyOf(nodes[0])).toBe('c1.c1_s1');
    expect(result.keyOf(nodes[8])).toBe('c1.c1_s2');
    expect(result.keyOf(nodes[nodes.length - 1])).toBe(result.keyOf(nodes[nodes.length - 2]));
    expect(result.systems.length).toBeGreaterThan(4);
  });

  it('keeps the clusters in a plane when asked', () => {
    const flat = nestedClusters(nodes, (node) => group.get(node.id)?.[0] ?? null, (node) => group.get(node.id)?.[1] ?? null, [], { ...options, flat: true });
    const tops = flat.clusters.filter((cluster) => cluster.depth === 1);
    for (const cluster of tops) expect(cluster.center.z).toBeCloseTo(0);
  });
});

describe('nestedClusters names', () => {
  it('names a sub-cluster that no word tells apart after the most used thing inside', () => {
    const nodes = ['qa', 'qb', 'qc'].map((name) => new GraphNode(`app::${name}`));
    const usage = [{ source: 'app::qa', target: 'app::qb', weight: 5 }, { source: 'app::qc', target: 'app::qb', weight: 2 }];
    const result = nestedClusters(nodes, () => 'c1', () => 'c1.s1', usage, options);
    expect(result.clusters.map((cluster) => cluster.name).filter((name) => name?.startsWith('cluster '))).toEqual([]);
  });
});

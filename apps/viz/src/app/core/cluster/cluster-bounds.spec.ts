import { describe, expect, it } from 'vitest';

import { GraphNode } from '../graph/graph-node';
import { clusterBounds, clusterLabel, clusterTitle, shortName, smallestHit } from './cluster-bounds';

const node = (id: string, group: string | number | null, x: number, y = 0, z = 0, radius = 0): GraphNode => {
  const result = new GraphNode(id);
  Object.assign(result, { x, y, z });
  result.write('group', group);
  result.write('radius', radius);
  return result;
};

describe('clusterBounds', () => {
  it('centres a cluster on its nodes and holds them all, with a margin', () => {
    const [bounds] = clusterBounds([node('a', 'g', -10), node('b', 'g', 10)], { minSize: 2 });
    expect(bounds.center).toEqual({ x: 0, y: 0, z: 0 });
    expect(bounds.size).toBe(2);
    expect(bounds.radius).toBeGreaterThan(10);
  });

  it('counts the radius of the nodes', () => {
    const [thin] = clusterBounds([node('a', 'g', -10), node('b', 'g', 10)], { minSize: 2 });
    const [fat] = clusterBounds([node('a', 'g', -10, 0, 0, 5), node('b', 'g', 10, 0, 0, 5)], { minSize: 2 });
    expect(fat.radius).toBeGreaterThan(thin.radius);
  });

  it('ignores lone nodes, nodes without cluster and unpositioned nodes', () => {
    const nodes = [node('a', 'g', 0), node('b', null, 1), node('c', null, 2), node('d', 'h', NaN), node('e', 'h', 3)];
    expect(clusterBounds(nodes, { minSize: 2 })).toEqual([]);
  });

  it('does not take a nearly empty group for a cluster', () => {
    const few = [node('p', 'p', 0), node('p.a', 'p', 1), node('p.b', 'p', 2)];
    const enough = [node('q', 'q', 0), ...['a', 'b', 'c', 'd'].map((name, i) => node(`q.${name}`, 'q', i))];
    expect(clusterBounds([...few, ...enough]).map((cluster) => cluster.group)).toEqual(['q']);
  });

  it('does not count the node naming the group among the nodes inside it', () => {
    const nodes = [node('p', 'p', 0), node('p.a', 'p', 1), node('p.b', 'p', 2), node('p.c', 'p', 3)];
    expect(clusterBounds(nodes)).toEqual([]);
    expect(clusterBounds(nodes, { minSize: 3 })).toHaveLength(1);
  });

  it('tells clusters apart, numbers included', () => {
    const nodes = [node('a', 1, 0), node('b', 1, 2), node('c', 2, 50), node('d', 2, 52)];
    expect(clusterBounds(nodes, { minSize: 2 }).map((bounds) => bounds.group)).toEqual([1, 2]);
  });
});

describe('clusterBounds on spheres', () => {
  it('makes one cluster per sphere a group has nodes on', () => {
    const nodes = [node('a', 'g', 10), node('b', 'g', -10), node('c', 'g', 20), node('d', 'g', -20)];
    const bounds = clusterBounds(nodes, { minSize: 2, spheresOf: () => ({ center: { x: 0, y: 0, z: 0 }, radii: [10, 20] }) });
    expect(bounds.map((cluster) => [cluster.group, cluster.layer, cluster.size])).toEqual([
      ['g', 1, 2],
      ['g', 2, 2],
    ]);
    expect(new Set(bounds.map((cluster) => cluster.key)).size).toBe(2);
  });

  it('measures from the centre of the system of each node', () => {
    const nodes = [node('a', 'g', 110), node('b', 'g', 90), node('c', 'g', 120), node('d', 'g', 80)];
    const bounds = clusterBounds(nodes, { minSize: 2, spheresOf: () => ({ center: { x: 100, y: 0, z: 0 }, radii: [10, 20] }) });
    expect(bounds.map((cluster) => cluster.layer)).toEqual([1, 2]);
  });

  it('keeps one cluster per group without spheres', () => {
    expect(clusterBounds([node('a', 'g', 10), node('b', 'g', 20)], { minSize: 2 })).toHaveLength(1);
  });
});

describe('smallestHit', () => {
  it('picks the most specific cluster', () => {
    const at = (key: string, radius: number) => ({ key, group: key, layer: null, size: 2, members: [], center: { x: 0, y: 0, z: 0 }, radius });
    expect(smallestHit([at('big', 30), at('small', 5), at('mid', 10)])?.key).toBe('small');
    expect(smallestHit([])).toBeNull();
  });
});

describe('clusterTitle', () => {
  it('keeps the tail of a dotted name', () => {
    expect(shortName('app.core.services')).toBe('core.services');
    expect(shortName('app')).toBe('app');
    expect(clusterTitle({ group: 'app.core.services', layer: null })).toBe('core.services');
    expect(clusterTitle({ group: 'app.core.services', layer: 2 })).toBe('core.services · 2');
    expect(clusterTitle({ group: 4, layer: null })).toBe('cluster 4');
  });
});

describe('clusterLabel', () => {
  it('names numbered clusters', () => {
    expect(clusterLabel({ group: 3, layer: null })).toBe('cluster 3');
    expect(clusterLabel({ group: 'app.core', layer: null })).toBe('app.core');
  });

  it('tells the sphere', () => {
    expect(clusterLabel({ group: 'app', layer: 2 })).toBe('app · sphere 2');
  });
});

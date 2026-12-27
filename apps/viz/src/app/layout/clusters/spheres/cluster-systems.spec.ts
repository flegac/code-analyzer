import { describe, expect, it } from 'vitest';

import { pairKey } from '../operations/cluster-links';
import { GraphNode } from '../../../graph/model/graph-node';
import { clusterSystems } from './cluster-systems';

const node = (id: string, group: string | number | null) => {
  const result = new GraphNode(id);
  result.write('group', group);
  return result;
};
const many = (group: string, count: number) => Array.from({ length: count }, (_, i) => node(`${group}.n${i}`, group));

describe('clusterSystems', () => {
  const nodes = [...many('a', 6), ...many('b', 5), ...many('tiny', 2), node('loose', null)];

  it('gives spheres to the clusters with enough nodes, and leaves the others in the middle', () => {
    const { keyOf, counts } = clusterSystems(nodes, [], 4);
    expect(keyOf(nodes[0])).toBe('a');
    expect(keyOf(nodes.find((n) => n.id === 'tiny.n0')!)).toBeNull();
    expect(counts.get('a')).toBe(6);
    expect(counts.get('b')).toBe(5);
    expect(counts.get(null)).toBe(3);
  });

  it('does not count the node naming the group', () => {
    const named = [node('p', 'p'), ...many('p', 3)];
    expect(clusterSystems(named, [], 4).counts.has('p')).toBe(false);
    expect(clusterSystems(named, [], 3).counts.get('p')).toBe(4);
  });

  it('keeps only the biggest clusters when there are too many', () => {
    const { counts } = clusterSystems(nodes, [], 4, 1);
    expect([...counts.keys()].filter((key) => key !== null)).toEqual(['a']);
    expect(counts.get(null)).toBe(nodes.length - 6);
  });

  it('weighs how much two clusters use one another', () => {
    const links = [
      { source: 'a.n0', target: 'b.n0', weight: 3 },
      { source: 'b.n1', target: 'a.n1', weight: 2 },
      { source: 'a.n0', target: 'a.n1', weight: 9 },
      { source: 'a.n0', target: 'loose', weight: 9 },
    ];
    const { weights } = clusterSystems(nodes, links, 4);
    expect(weights.get(pairKey('a', 'b'))).toBe(5);
    expect(weights.size).toBe(1);
  });

  it('numbers cluster by their number', () => {
    const numbered = Array.from({ length: 5 }, (_, i) => node(`x${i}`, 7));
    expect(clusterSystems(numbered, [], 4).counts.get('7')).toBe(5);
  });
});

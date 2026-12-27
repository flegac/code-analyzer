import { describe, expect, it } from 'vitest';

import { belowCluster, ranksBeside, type TreeStep, walkTree } from './tree-walk';

const cluster = (id: string): TreeStep => ({ id, kind: 'cluster' });
const node = (id: string): TreeStep => ({ id, kind: 'node' });

// big: a sub-cluster of two nodes and a node of its own; small: one node
const paths = [
  [cluster('small'), node('z')],
  [cluster('big'), node('a')],
  [cluster('big'), cluster('sub'), node('c')],
  [cluster('big'), cluster('sub'), node('b')],
];

describe('walkTree', () => {
  it('enters at the fullest cluster, or the last one going back', () => {
    expect(walkTree(paths, null, 'down')).toEqual(cluster('big'));
    expect(walkTree(paths, null, 'next')).toEqual(cluster('big'));
    expect(walkTree(paths, null, 'previous')).toEqual(cluster('small'));
    expect(walkTree(paths, null, 'up')).toBeNull();
  });

  it('goes down to the first child, sub-clusters before nodes, and back up', () => {
    expect(walkTree(paths, cluster('big'), 'down')).toEqual(cluster('sub'));
    expect(walkTree(paths, cluster('sub'), 'down')).toEqual(node('b'));
    expect(walkTree(paths, node('b'), 'down')).toEqual(node('b'));
    expect(walkTree(paths, node('b'), 'up')).toEqual(cluster('sub'));
    expect(walkTree(paths, cluster('big'), 'up')).toBeNull();
  });

  it('goes round what has the same parent', () => {
    expect(walkTree(paths, cluster('sub'), 'next')).toEqual(node('a'));
    expect(walkTree(paths, node('a'), 'next')).toEqual(cluster('sub'));
    expect(walkTree(paths, cluster('big'), 'previous')).toEqual(cluster('small'));
    expect(walkTree(paths, node('z'), 'next')).toEqual(node('z'));
  });

  it('takes the most used element first, and ranks what is beside in the same order', () => {
    const used = (id: string, uses: number): TreeStep => ({ ...node(id), uses });
    const two = [[cluster('c'), used('a', 1)], [cluster('c'), used('b', 5)], [cluster('c'), cluster('in'), node('x')]];

    expect(walkTree(two, cluster('in'), 'next')?.id).toBe('b');
    expect(Object.fromEntries(ranksBeside(two, cluster('in')))).toEqual({ a: 2, b: 1, x: 0 });
  });

  it('stays in the sub-project at the outermost level', () => {
    const top = (id: string, home: string): TreeStep => ({ ...cluster(id), home });
    const two = [[top('a', 'one'), node('x')], [top('b', 'two'), node('y')], [top('c', 'one'), node('z')]];
    expect(walkTree(two, cluster('a'), 'next')?.id).toBe('c');
    expect(walkTree(two, cluster('c'), 'next')?.id).toBe('a');
    expect(walkTree(two, cluster('b'), 'next')?.id).toBe('b');
  });
});

describe('belowCluster', () => {
  it('drops the sphere standing for a cluster, not the folders of one that starts apart', () => {
    const community = [{ top: 'c1', chain: ['s1'] }, { top: 'c1', chain: ['s1', 's1_a'] }];
    const project = [{ top: 'web', chain: ['domain', 'domain.themes'] }, { top: 'web', chain: ['application'] }];

    expect(belowCluster([...community, ...project])).toEqual([[], ['s1_a'], ['domain', 'domain.themes'], ['application']]);
  });
});

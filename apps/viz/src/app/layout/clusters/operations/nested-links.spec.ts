import { describe, expect, it } from 'vitest';

import { nestedClusterLinks } from './nested-links';

// root > a > (a1, a2), root > b
const parentOf = new Map<string, string | null>([
  ['root', null],
  ['a', 'root'],
  ['b', 'root'],
  ['a1', 'a'],
  ['a2', 'a'],
]);
const clusterOf = new Map([
  ['n1', 'a1'],
  ['n2', 'a2'],
  ['n3', 'b'],
  ['n4', 'a'],
]);
const use = (source: string, target: string, weight: number) => ({ source, target, weight });

describe('nestedClusterLinks', () => {
  it('links the sub-clusters side by side in the cluster that holds them', () => {
    const [link] = nestedClusterLinks([use('n1', 'n2', 8)], clusterOf, parentOf);
    expect(link).toMatchObject({ scope: 'a', from: 'a1', to: 'a2', forward: 8, backward: 0 });
  });

  it('takes a use between deep nodes for the sub-clusters of the level where they part', () => {
    const [link] = nestedClusterLinks([use('n1', 'n3', 9)], clusterOf, parentOf);
    expect(link).toMatchObject({ scope: 'root', from: 'a', to: 'b', forward: 9 });
  });

  it('counts the way back on the other side', () => {
    const [link] = nestedClusterLinks([use('n1', 'n2', 6), use('n2', 'n1', 5)], clusterOf, parentOf);
    expect(link).toMatchObject({ forward: 6, backward: 5 });
  });

  it('leaves out a use between a cluster and what is inside it', () => {
    expect(nestedClusterLinks([use('n4', 'n1', 10)], clusterOf, parentOf)).toEqual([]);
  });

  it('keeps only the substantial links of each cluster', () => {
    expect(nestedClusterLinks([use('n1', 'n2', 2)], clusterOf, parentOf)).toEqual([]);
  });
});

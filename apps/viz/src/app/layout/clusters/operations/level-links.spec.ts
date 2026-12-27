import { describe, expect, it } from 'vitest';

import { linksOfCluster } from './level-links';

const chains = new Map([
  ['a', ['top', 'one']],
  ['b', ['top', 'one']],
  ['c', ['top', 'two']],
  ['loose', ['top']],
  ['d', ['far', 'deep']],
]);
const use = (source: string, target: string) => ({ source, target, weight: 1 });
const links = [use('a', 'c'), use('b', 'c'), use('c', 'a'), use('a', 'b'), use('a', 'd'), use('a', 'loose')];

describe('linksOfCluster', () => {
  it('adds up the uses with the clusters beside it and beside those around it', () => {
    expect(linksOfCluster(links, chains, 'one')).toEqual([
      { from: 'one', to: 'two', forward: 2, backward: 1 },
      { from: 'far', to: 'one', forward: 0, backward: 1 },
    ]);
  });

  it('takes everything inside a cluster of the top', () => {
    expect(linksOfCluster(links, chains, 'top')).toEqual([{ from: 'far', to: 'top', forward: 0, backward: 1 }]);
  });

  it('finds nothing for an unknown cluster', () => {
    expect(linksOfCluster(links, chains, 'nowhere')).toEqual([]);
  });
});

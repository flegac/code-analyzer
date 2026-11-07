/** The groups of data before and after the regrouping. */

import { communityCount, renumber } from '../louvain';
import { unusedData, type Usage } from './dop-usage';

export function currentPartition(usage: Usage): number[] {
  const indices = new Map<string, number>();
  return usage.currentGroup.map((group) => {
    let index = indices.get(group);
    if (index === undefined) {
      index = indices.size;
      indices.set(group, index);
    }
    return index;
  });
}

/** Louvain communities, with every unused data node moved to one dedicated group. */
export function proposedPartition(usage: Usage, communities: readonly number[]): number[] {
  const unused = new Set(unusedData(usage));
  const deadGroup = communityCount(communities);
  return renumber(communities.map((community, data) => (unused.has(data) ? deadGroup : community)));
}

export function homeOf(usage: Usage, partition: readonly number[], transformation: number): number | null {
  const weights = new Map<number, number>();
  for (const [data, weight] of usage.uses[transformation]) {
    weights.set(partition[data], (weights.get(partition[data]) ?? 0) + weight);
  }
  let best: [number, number] | null = null;
  for (const [group, weight] of [...weights].sort((a, b) => a[0] - b[0])) {
    if (best === null || weight > best[1]) best = [group, weight];
  }
  return best ? best[0] : null;
}

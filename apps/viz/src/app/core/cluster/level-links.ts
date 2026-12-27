import { type ClusterLink, type NodeLink, clusterLinks } from './cluster-links';

/**
 * What the cluster `id`, of any level, exchanges: the uses of the elements inside it with those outside, added up.
 * The other end is the cluster that stands beside it or beside one of the clusters around it. `chains` gives the
 * clusters holding each element, outermost first.
 */
export function linksOfCluster(links: Iterable<NodeLink>, chains: ReadonlyMap<string, readonly string[]>, id: string): ClusterLink[] {
  const own = [...chains.values()].find((chain) => chain.includes(id));
  if (!own) return [];
  const level = own.indexOf(id);
  const clusterOf = new Map<string, string>();
  for (const [node, chain] of chains) {
    let at = 0;
    while (at <= level && chain[at] === own[at]) at++;
    // inside it, or else in the first cluster off its way; an element directly in a cluster around it is in none
    const found = at > level ? id : chain[at];
    if (found !== undefined) clusterOf.set(node, found);
  }
  return clusterLinks(links, clusterOf, Infinity).filter((link) => link.from === id || link.to === id);
}

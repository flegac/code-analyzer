import { type ClusterLink, type NodeLink, SUBSTANTIAL, pairKey, substantialLinks } from './cluster-links';

/** The link between two sub-clusters of the same cluster, `scope`. */
export interface ScopedLink extends ClusterLink {
  scope: string;
}

/** The chain of clusters holding `id`, outermost first, itself last. */
function chainOf(id: string, parentOf: ReadonlyMap<string, string | null>): string[] {
  const chain: string[] = [];
  for (let current: string | null | undefined = id; current != null && chain.length < 64; current = parentOf.get(current)) chain.unshift(current);
  return chain;
}

/**
 * The links between the sub-clusters of each cluster, at every level of the hierarchy: a use between two nodes counts for
 * the two sub-clusters, side by side in one cluster, that hold them. Only the substantial ones are kept in each cluster
 * (see `substantialLinks`), so that a level that is crossed by few uses draws nothing. `clusterOf` gives the deepest cluster
 * of a node, `parentOf` the cluster around each cluster.
 */
export function nestedClusterLinks(
  links: Iterable<NodeLink>,
  clusterOf: ReadonlyMap<string, string>,
  parentOf: ReadonlyMap<string, string | null>,
  limits: { minUses: number; minShare: number } = SUBSTANTIAL,
): ScopedLink[] {
  const chains = new Map<string, string[]>();
  const chain = (id: string): string[] => chains.get(id) ?? chains.set(id, chainOf(id, parentOf)).get(id)!;
  const byScope = new Map<string, Map<string, ClusterLink>>();

  for (const { source, target, weight } of links) {
    const a = clusterOf.get(source);
    const b = clusterOf.get(target);
    if (a === undefined || b === undefined || a === b) continue;
    const up = chain(a);
    const down = chain(b);
    let shared = 0;
    while (shared < up.length && shared < down.length && up[shared] === down[shared]) shared++;
    // one holds the other, or they share nothing: no pair of sub-clusters side by side
    if (shared === 0 || shared >= up.length || shared >= down.length) continue;
    const scope = up[shared - 1];
    const [from, to] = [up[shared], down[shared]];
    const pairs = byScope.get(scope) ?? byScope.set(scope, new Map()).get(scope)!;
    const key = pairKey(from, to);
    let pair = pairs.get(key);
    if (!pair) {
      pair = from < to ? { from, to, forward: 0, backward: 0 } : { from: to, to: from, forward: 0, backward: 0 };
      pairs.set(key, pair);
    }
    if (from === pair.from) pair.forward += weight;
    else pair.backward += weight;
  }

  return [...byScope].flatMap(([scope, pairs]) => substantialLinks([...pairs.values()], undefined, limits).map((link): ScopedLink => ({ ...link, scope })));
}

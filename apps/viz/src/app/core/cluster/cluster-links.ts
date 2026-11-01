/** A link between two nodes, as far as the clusters are concerned. */
export interface NodeLink {
  source: string;
  target: string;
  weight: number;
}

/** All the links from one cluster to another, and back: they are drawn as a single link between the two. */
export interface ClusterLink {
  /** The two clusters, `from` sorting before `to`. */
  from: string;
  to: string;
  /** Uses from `from` to `to`, and from `to` to `from`. */
  forward: number;
  backward: number;
}

export const pairKey = (a: string, b: string): string => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

/**
 * The links between clusters: those of the nodes inside two different clusters, summed per pair of clusters. A pair
 * with links both ways is one link with a weight on each side. At most `limit` pairs are kept, the strongest, and
 * the pairs `keep` says so, whatever their weight.
 */
export function clusterLinks(
  links: Iterable<NodeLink>,
  clusterOf: ReadonlyMap<string, string>,
  limit: number,
  keep: (a: string, b: string) => boolean = () => false,
): ClusterLink[] {
  const pairs = new Map<string, ClusterLink>();
  for (const { source, target, weight } of links) {
    const from = clusterOf.get(source);
    const to = clusterOf.get(target);
    if (from === undefined || to === undefined || from === to) continue;
    const key = pairKey(from, to);
    let pair = pairs.get(key);
    if (!pair) {
      pair = from < to ? { from, to, forward: 0, backward: 0 } : { from: to, to: from, forward: 0, backward: 0 };
      pairs.set(key, pair);
    }
    if (from === pair.from) pair.forward += weight;
    else pair.backward += weight;
  }

  const all = [...pairs.values()];
  const strongest = [...all].sort((a, b) => b.forward + b.backward - (a.forward + a.backward) || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  const kept = new Set(strongest.slice(0, limit));
  for (const pair of all) if (keep(pair.from, pair.to)) kept.add(pair);
  return strongest.filter((pair) => kept.has(pair));
}

/** Whether a link between two clusters shows its detail: both are among the checked ones. */
export const showsDetail = (checked: ReadonlySet<string>, a: string, b: string): boolean => checked.has(a) && checked.has(b);

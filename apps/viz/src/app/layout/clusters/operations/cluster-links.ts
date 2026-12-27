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
  /** Neither way is the wrong one (one cluster is a folder of the other): the link is not coloured by direction. */
  plain?: boolean;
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

/** What makes a link between two clusters worth drawing: enough uses, and a real share of what one of the two uses outside itself. */
export const SUBSTANTIAL = { minUses: 5, minShare: 0.2 } as const;

/**
 * The links that carry a substantial part of the traffic between clusters. A link with few uses saturates the drawing
 * and says nothing, so it is left out: it must have at least `minUses` uses and make up at least `minShare` of all the
 * uses that go out of, or into, one of its two clusters. The pairs `keep` says so stay whatever their weight.
 */
export function substantialLinks(
  pairs: readonly ClusterLink[],
  keep: (a: string, b: string) => boolean = () => false,
  { minUses, minShare }: { minUses: number; minShare: number } = SUBSTANTIAL,
): ClusterLink[] {
  const traffic = new Map<string, number>();
  for (const { from, to, forward, backward } of pairs) {
    const weight = forward + backward;
    traffic.set(from, (traffic.get(from) ?? 0) + weight);
    traffic.set(to, (traffic.get(to) ?? 0) + weight);
  }
  const substantial = ({ from, to, forward, backward }: ClusterLink): boolean => {
    const weight = forward + backward;
    return weight >= minUses && weight >= minShare * Math.min(traffic.get(from) ?? 0, traffic.get(to) ?? 0);
  };
  return pairs.filter((pair) => substantial(pair) || keep(pair.from, pair.to));
}

/** Whether a link between two clusters shows its detail: both are among the checked ones. */
export const showsDetail = (checked: ReadonlySet<string>, a: string, b: string): boolean => checked.has(a) && checked.has(b);

import { type ClusterLink, clusterLinks } from '../../layout/clusters/operations/cluster-links';
import { WeightedGraph } from './louvain';

/** A few clusters that exchange more with one another than with the rest. */
export interface Area {
  id: string;
  /** Its clusters, biggest first. */
  members: readonly string[];
}

/** With no more clusters than this, grouping them would hide more than it tells. */
const MIN_TO_GROUP = 13;
const MOST_AREAS = 8;
/** Lower resolutions give fewer, larger groups: tried in turn until few enough, so that there are as many as allowed. */
const RESOLUTIONS = [2.5, 2, 1.6, 1.3, 1, 0.8, 0.6, 0.45, 0.3, 0.2];

/**
 * Groups the clusters into a handful of areas by what they exchange (Louvain again, one level up). `size` orders the
 * clusters of an area. Null when there are too few clusters to bother, or when no grouping comes out.
 */
export function areasOf(pairs: readonly ClusterLink[], size: (key: string) => number): Area[] | null {
  const keys = [...new Set(pairs.flatMap((pair) => [pair.from, pair.to]))].sort();
  if (keys.length < MIN_TO_GROUP) return null;
  const index = new Map(keys.map((key, position) => [key, position]));
  const graph = new WeightedGraph(keys.length);
  // by order of magnitude: one heavy pair would otherwise decide alone
  for (const { from, to, forward, backward } of pairs) graph.addEdge(index.get(from)!, index.get(to)!, Math.log1p(forward + backward));
  let partition: number[] = [];
  for (const resolution of RESOLUTIONS) {
    partition = graph.communities(resolution);
    if (new Set(partition).size <= MOST_AREAS) break;
  }
  const groups = new Map<number, string[]>();
  keys.forEach((key, position) => groups.set(partition[position], [...(groups.get(partition[position]) ?? []), key]));
  if (groups.size < 2) return null;
  return [...groups.values()]
    .map((members) => members.sort((a, b) => size(b) - size(a) || a.localeCompare(b)))
    .sort((a, b) => b.length - a.length)
    .map((members, position) => ({ id: `area:${position}`, members }));
}

/** The exchanges between what the table shows: clusters of one area that is closed count as that area. */
export function betweenItems(pairs: readonly ClusterLink[], itemOf: ReadonlyMap<string, string>): ClusterLink[] {
  const links = pairs.flatMap(({ from, to, forward, backward }) => [
    { source: from, target: to, weight: forward },
    { source: to, target: from, weight: backward },
  ]);
  return clusterLinks(links.filter((link) => link.weight > 0), itemOf, Infinity);
}

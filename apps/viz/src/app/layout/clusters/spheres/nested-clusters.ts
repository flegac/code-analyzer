import { nameClusters } from '../operations/cluster-names';
import type { NodeLink } from '../operations/cluster-links';
import { NAME_SEPARATOR } from '../../../graph/model/data-class';
import type { GraphNode } from '../../../graph/model/graph-node';
import { type SolarCluster, type SolarOptions, solarSystem } from './solar-system';
import type { SphereSystem } from './sphere-systems';

export interface NestedClusters {
  systems: SphereSystem[];
  /** The clusters and the sub-clusters inside them, outermost first. */
  clusters: SolarCluster[];
  /** The id of the system a node lives in. */
  keyOf: (node: GraphNode) => string | null;
}

/** Ids are cut at dots, colons and slashes to find the nesting: a name must not hold any. */
/** What a node is named after: a card stands for what it gathers. */
const namingIds = (node: GraphNode): string[] => {
  const gathered = [node.read<string>('dataIds'), node.read<string>('operationIds')].flatMap((list) => list?.split(NAME_SEPARATOR) ?? []);
  return gathered.length > 0 ? gathered : [node.id];
};

/** How a cluster is named among the clusters of the layout. */
export const clusterToken = (name: string): string => name.replace(/[.:/\s]+/g, '_');
const tokenOf = clusterToken;
/** The last parts of an id: `a.b::Mesh/update` gives `Mesh/update`. */
const shortName = (id: string): string => id.split(/::|\./).filter(Boolean).at(-1) ?? id;

/**
 * Clusters that hold sub-clusters, laid out like the folders of the hierarchy: each cluster is a sphere, its
 * sub-clusters are spheres inside it, and its own nodes sit on layers around them. `clusterOf` says the cluster of a
 * node (null for none), `subOf` its sub-cluster.
 */
export function nestedClusters(
  nodes: readonly GraphNode[],
  clusterOf: (node: GraphNode) => string | null,
  subOf: (node: GraphNode) => string | null,
  usage: readonly NodeLink[],
  options: SolarOptions,
): NestedClusters {
  const stand = new Map<string, string>();
  const real = new Map<string, string>();
  const given = new Map<string, string>();
  const keys = new Map<string, string>();
  const subMembers = new Map<string, Map<string, string[]>>();
  nodes.forEach((node, index) => {
    const cluster = clusterOf(node);
    const sub = cluster === null ? null : subOf(node);
    const clusterKey = cluster === null ? null : tokenOf(cluster);
    const subKey = sub === null ? null : tokenOf(sub);
    const id = clusterKey === null ? `~${index}` : subKey === null ? `${clusterKey}::${index}` : `${clusterKey}.${subKey}::${index}`;
    stand.set(node.id, id);
    real.set(id, node.id);
    if (cluster === null || clusterKey === null) return;
    keys.set(clusterKey, cluster);
    if (subKey === null) return;
    const subs = subMembers.get(clusterKey) ?? subMembers.set(clusterKey, new Map()).get(clusterKey)!;
    const members = subs.get(subKey) ?? subs.set(subKey, []).get(subKey)!;
    for (const naming of namingIds(node)) members.push(naming);
    const name = node.read<string>('subclusterName');
    if (name !== null) given.set(`${clusterKey}.${subKey}`, name);
  });

  const links = usage.flatMap(({ source, target, weight }) => {
    const from = stand.get(source);
    const to = stand.get(target);
    return from !== undefined && to !== undefined ? [{ source: from, target: to, weight }] : [];
  });
  const realOf = (id: string) => real.get(id) ?? id;
  const { roomOf } = options;
  const solar = solarSystem([...stand.values()], links, { ...options, ...(roomOf ? { roomOf: (ids: readonly string[]) => roomOf(ids.map(realOf)) } : {}) });

  // the sub-clusters are named after what they hold, apart from the words their cluster is made of
  const names = new Map<string, string>();
  for (const [cluster, subs] of subMembers) {
    for (const [sub, name] of nameClusters(subs)) names.set(`${cluster}.${sub}`, name);
  }
  // a name that is only a number says nothing: the most used thing inside stands for the cluster
  const degree = new Map<string, number>();
  for (const { source, target, weight } of usage) for (const id of [source, target]) degree.set(id, (degree.get(id) ?? 0) + weight);
  for (const [cluster, subs] of subMembers) {
    for (const [sub, members] of subs) {
      const id = `${cluster}.${sub}`;
      if (!names.get(id)?.startsWith('cluster ')) continue;
      const main = members.reduce((best, one) => ((degree.get(one) ?? 0) > (degree.get(best) ?? 0) ? one : best));
      names.set(id, shortName(main));
    }
  }
  for (const [id, name] of given) names.set(id, name);
  const clusters = solar.clusters.map((cluster) => ({ ...cluster, ...(names.has(cluster.id) ? { name: names.get(cluster.id) } : {}), ...(keys.has(cluster.id) ? { key: keys.get(cluster.id) } : {}) }));

  return {
    systems: solar.systems,
    clusters,
    keyOf: (node) => solar.clusterOf.get(stand.get(node.id) ?? '') ?? null,
  };
}

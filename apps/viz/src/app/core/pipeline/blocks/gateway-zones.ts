import type { CodeGraph } from '../../graph/code-graph';
import { WeightedGraph } from '../louvain';
import { clusterOf } from './cluster-titles';

export type ZoneMode = 'cluster' | 'coupled';

export interface ZoneOptions {
  mode: ZoneMode;
  /** Louvain resolution when clusters are grouped by how much they use each other. */
  resolution: number;
  /** Clusters named together, one line per zone: they share a gateway whatever the mode says. */
  groups: readonly string[];
  useKinds: ReadonlySet<string>;
}

const listed = (groups: readonly string[]): string[][] => groups.map((line) => line.split(/[\s,;]+/).filter(Boolean)).filter((zone) => zone.length > 0);

/** How much each pair of clusters uses each other, in either direction. */
function coupling(graph: CodeGraph, useKinds: ReadonlySet<string>): Map<string, Map<string, number>> {
  const clusters = new Map(graph.nodes.flatMap((node) => (clusterOf(node) === null ? [] : [[node.id, clusterOf(node) as string] as const])));
  const weights = new Map<string, Map<string, number>>();
  const add = (a: string, b: string, weight: number) => {
    const row = weights.get(a) ?? weights.set(a, new Map()).get(a)!;
    row.set(b, (row.get(b) ?? 0) + weight);
  };
  for (const edge of graph.edges) {
    const from = clusters.get(edge.source);
    const to = clusters.get(edge.target);
    if (!useKinds.has(edge.kind) || from === undefined || to === undefined || from === to) continue;
    add(from, to, edge.count ?? 1);
    add(to, from, edge.count ?? 1);
  }
  return weights;
}

/** The zone (the group of clusters one gateway stands for) of every cluster of the graph. */
export function zonesOf(graph: CodeGraph, options: ZoneOptions): Map<string, string> {
  const clusters = [...new Set(graph.nodes.flatMap((node) => clusterOf(node) ?? []))].sort();
  const zones = new Map(clusters.map((cluster) => [cluster, cluster] as const));

  if (options.mode === 'coupled' && clusters.length > 1) {
    const weights = coupling(graph, options.useKinds);
    const links = new WeightedGraph(clusters.length);
    clusters.forEach((cluster, index) => {
      for (const [other, weight] of weights.get(cluster) ?? []) {
        const at = clusters.indexOf(other);
        if (index < at) links.addEdge(index, at, weight);
      }
    });
    const partition = links.communities(options.resolution);
    clusters.forEach((cluster, index) => zones.set(cluster, `z${partition[index]}`));
  }

  listed(options.groups).forEach((zone, index) => {
    for (const cluster of zone) if (zones.has(cluster)) zones.set(cluster, `g${index}`);
  });
  return zones;
}

import { nameClusters } from '../../../layout/clusters/operations/cluster-names';
import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';

/** Whether a cluster value stands for "no cluster": `isolated`, or `isolated.<project>` when the nodes are kept with their project. */
export const isIsolated = (cluster: string): boolean => cluster === 'isolated' || cluster.startsWith('isolated.');

/** The cluster a node belongs to, `null` for the nodes outside any (and for the isolated ones). */
export const clusterOf = (node: CodeNode): string | null => {
  const cluster = node.attrs?.['cluster'];
  return typeof cluster === 'string' && !isIsolated(cluster) ? cluster : null;
};

/** The title of each cluster: the name the structure gave it, else the one found in what it holds. */
export function clusterTitles(graph: CodeGraph): (cluster: string) => string {
  const naming = new Map<string, string[]>();
  const given = new Map<string, string>();
  for (const node of graph.nodes) {
    const cluster = clusterOf(node);
    if (cluster === null) continue;
    naming.set(cluster, [...(naming.get(cluster) ?? []), node.id]);
    const name = node.attrs?.['clusterName'];
    if (typeof name === 'string') given.set(cluster, name);
  }
  const names = nameClusters(naming);
  return (cluster) => given.get(cluster) ?? names.get(cluster) ?? `cluster ${cluster}`;
}

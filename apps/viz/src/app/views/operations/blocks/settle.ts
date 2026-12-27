import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { type BlockDefinition, type BlockOutput, numberParam } from '../block';
import { isIsolated } from './cluster-titles';

const clusterValue = (node: CodeNode): string | null => {
  const cluster = node.attrs?.['cluster'];
  return typeof cluster === 'string' && !isIsolated(cluster) ? cluster : null;
};

/** The cluster all the links of a node go to, when it is one only and not the node's own. */
function adoptedBy(node: CodeNode, around: readonly CodeNode[]): string | null {
  const own = clusterValue(node);
  const clusters = around.map(clusterValue).filter((cluster): cluster is string => cluster !== null);
  const [first] = clusters;
  return clusters.length > 0 && first !== own && clusters.every((cluster) => cluster === first) ? first : null;
}

/** The sub-cluster the neighbours of a node most often belong to inside `cluster`, if they have one. */
function subclusterAmong(neighbours: readonly CodeNode[], cluster: string): string | null {
  const votes = new Map<string, number>();
  for (const neighbour of neighbours) {
    const sub = neighbour.attrs?.['subcluster'];
    if (clusterValue(neighbour) === cluster && typeof sub === 'string') votes.set(sub, (votes.get(sub) ?? 0) + 1);
  }
  return [...votes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
}

/**
 * Brings every node whose links all lead into one other cluster into that cluster. Merging members into cards moves
 * links around, so a function or a card may end up with a single link going to a cluster it does not belong to.
 * Nodes move one after the other, so two nodes linked only to each other end up together.
 */
export function settleLooseNodes(graph: CodeGraph, rounds: number): { graph: CodeGraph; moved: number } {
  const byId = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const links = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (edge.kind === 'contains' || !byId.has(edge.source) || !byId.has(edge.target)) continue;
    links.set(edge.source, [...(links.get(edge.source) ?? []), edge.target]);
    links.set(edge.target, [...(links.get(edge.target) ?? []), edge.source]);
  }
  let moved = 0;
  for (let round = 0; round < rounds; round++) {
    let changed = 0;
    for (const node of graph.nodes) {
      const current = byId.get(node.id)!;
      const around = (links.get(node.id) ?? []).map((id) => byId.get(id)!);
      const cluster = adoptedBy(current, around);
      if (cluster === null) continue;
      changed++;
      const { subcluster: _left, subclusterName: _name, ...attrs } = current.attrs ?? {};
      const sub = subclusterAmong(around, cluster);
      byId.set(node.id, { ...current, attrs: { ...attrs, cluster, ...(sub === null ? {} : { subcluster: sub }) } });
    }
    moved += changed;
    if (changed === 0) break;
  }
  return { graph: moved === 0 ? graph : { ...graph, nodes: graph.nodes.map((node) => byId.get(node.id)!) }, moved };
}

const settle: BlockDefinition = {
  type: 'settle-loose-nodes',
  label: 'Adopt loose nodes',
  group: 'cluster',
  description: 'A node whose links all go to one other cluster joins it, so that lines no longer run from a lone node across the drawing. Run it after the blocks that gather members into cards.',
  defaults: { rounds: 3 },
  fields: [{ key: 'rounds', label: 'Rounds', kind: 'number', min: 1, max: 10, step: 1 }],
  apply: (graph, params): BlockOutput => {
    const { graph: result, moved } = settleLooseNodes(graph, numberParam(params, 'rounds', 3));
    return { graph: result, info: moved === 0 ? 'none moved' : `${moved} nodes moved` };
  },
};

export const SETTLE_BLOCKS: readonly BlockDefinition[] = [settle];

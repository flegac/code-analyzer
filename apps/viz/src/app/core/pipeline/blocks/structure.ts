import type { CodeGraph, CodeNode } from '../../graph/code-graph';
import { type BlockDefinition, type BlockOutput } from '../block';
import { ancestorWhere } from '../graph-ops';

const titleOf = (node: CodeNode): string => node.name ?? node.id.split(/::|\//).pop() ?? node.id;

/**
 * Clusters from the real organisation of the code: the folder holding a file is the cluster, the file a group inside
 * it. A file with no folder is a cluster of its own. The names are the real ones.
 */
export function clusterByStructure(graph: CodeGraph): { graph: CodeGraph; clusters: number } {
  const byId = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const folders = new Set<string>();
  const unitOf = (node: CodeNode): CodeNode | null => ancestorWhere(node, byId, (candidate) => candidate.kind === 'module');
  for (const node of graph.nodes) if (node.kind === 'module' && node.parent && byId.has(node.parent)) folders.add(node.parent);

  const clusters = new Set<string>();
  const nodes = graph.nodes.map((node): CodeNode => {
    const unit = unitOf(node);
    if (unit === null) {
      if (!folders.has(node.id)) return node;
      clusters.add(node.id);
      return { ...node, attrs: { ...node.attrs, cluster: node.id, clusterName: titleOf(node) } };
    }
    const folder = unit.parent ? byId.get(unit.parent) : undefined;
    const cluster = folder?.id ?? unit.id;
    clusters.add(cluster);
    const named = { cluster, clusterName: titleOf(folder ?? unit) };
    return { ...node, attrs: { ...node.attrs, ...named, ...(folder ? { subcluster: unit.id, subclusterName: titleOf(unit) } : {}) } };
  });
  return { graph: { ...graph, nodes }, clusters: clusters.size };
}

const structureClusters: BlockDefinition = {
  type: 'structure-clusters',
  label: 'Clusters from the structure',
  group: 'cluster',
  description:
    'Puts every node in the cluster of the folder that holds its file, and in the group of its file, with their real names. ' +
    'The clusters are then those of the code as it is organised: run the cluster classes after it to draw them like the communities.',
  defaults: {},
  fields: [],
  apply: (graph): BlockOutput => {
    const { graph: result, clusters } = clusterByStructure(graph);
    return { graph: result, info: clusters === 0 ? 'no file to cluster' : `${clusters} clusters` };
  },
};

export const STRUCTURE_BLOCKS: readonly BlockDefinition[] = [structureClusters];

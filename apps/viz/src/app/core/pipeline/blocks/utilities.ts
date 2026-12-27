import { type CodeGraph, type CodeNode, TYPE_KINDS } from '../../../graph/model/code-graph';
import { type BlockDefinition, type BlockOutput, numberParam } from '../block';
import { clusterOf } from './cluster-titles';

/** What the cluster of the shared utilities is called; the arrows to it can be told apart by it. */
const UTILITIES = 'shared utilities';
export const isUtilities = (cluster: string): boolean => cluster.startsWith(UTILITIES);

/** A cluster smaller than this is a crumb: using something from several of them says nothing. */
const MIN_CLUSTER_SIZE = 10;
/** With fewer clusters than this, being used by several of them says nothing either. */
const MIN_CLUSTERS = 5;
/** Names the collections of the languages have too (`x.length`): a link guessed from one says nothing. */
const BUILT_IN = new Set(['length', 'size', 'len']);

/**
 * Moves what a share of the clusters use (common types, tools) into a cluster of its own, one per sub-project: those
 * uses cross everything and hide how the rest fits together. A type is judged and moved with all its members.
 */
function setAside(graph: CodeGraph, share: number, minUsers: number): BlockOutput {
  const byId = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const projectOf = (node: CodeNode): string => (typeof node.attrs?.['project'] === 'string' ? node.attrs['project'] : '');
  const unitOf = (node: CodeNode): string => {
    for (let at: CodeNode | undefined = node; at; at = byId.get(at.parent ?? '')) if (TYPE_KINDS.has(at.kind)) return at.id;
    return node.id;
  };
  const sizes = new Map<string, number>();
  for (const node of graph.nodes) {
    const cluster = clusterOf(node);
    if (cluster !== null) sizes.set(cluster, (sizes.get(cluster) ?? 0) + 1);
  }
  const big = new Map<string, Set<string>>();
  for (const node of graph.nodes) {
    const cluster = clusterOf(node);
    if (cluster === null || sizes.get(cluster)! < MIN_CLUSTER_SIZE) continue;
    big.set(projectOf(node), (big.get(projectOf(node)) ?? new Set<string>()).add(cluster));
  }
  const declared = new Map<string, number>();
  for (const { name } of graph.nodes) declared.set(name ?? '', (declared.get(name ?? '') ?? 0) + 1);
  const users = new Map<string, Set<string>>();
  for (const { source, target, kind, confidence } of graph.edges) {
    if (kind === 'contains') continue;
    const [from, to] = [byId.get(source), byId.get(target)];
    if (!from || !to || BUILT_IN.has(to.name ?? '') || projectOf(from) !== projectOf(to)) continue;
    if (confidence === 'heuristic' && (declared.get(to.name ?? '') ?? 0) > 1) continue;
    const [user, used] = [clusterOf(from), clusterOf(to)];
    if (user === null || used === null || user === used || sizes.get(user)! < MIN_CLUSTER_SIZE || unitOf(from) === unitOf(to)) continue;
    users.set(unitOf(to), (users.get(unitOf(to)) ?? new Set<string>()).add(user));
  }
  const aside = new Set<string>();
  const nodes = graph.nodes.map((node): CodeNode => {
    const total = big.get(projectOf(node))?.size ?? 0;
    const unit = unitOf(node);
    if (total < MIN_CLUSTERS || (users.get(unit)?.size ?? 0) < Math.max(minUsers, Math.ceil(share * total))) return node;
    aside.add(unit);
    const { subcluster: _sub, subclusterName: _name, clusterName: _title, ...attrs } = node.attrs ?? {};
    const project = projectOf(node);
    return { ...node, attrs: { ...attrs, cluster: project === '' ? UTILITIES : `${UTILITIES} of ${project.split('/').pop()}` } };
  });
  return { graph: { ...graph, nodes }, info: `${aside.size} shared utilities set aside` };
}

export const UTILITY_BLOCKS: readonly BlockDefinition[] = [
  {
    type: 'set-aside-utilities',
    label: 'Set the shared utilities aside',
    group: 'cluster',
    description: 'Gathers what many clusters use into a cluster of its own, whose arrows are left out: the rest reads better.',
    defaults: { share: 0.08, minUsers: 4 },
    fields: [
      { key: 'share', label: 'Used by this share of the clusters', kind: 'number', min: 0.05, max: 1, step: 0.05 },
      { key: 'minUsers', label: 'And by at least this many', kind: 'number', min: 2, max: 50, step: 1 },
    ],
    apply: (graph, params) => setAside(graph, numberParam(params, 'share', 0.08), numberParam(params, 'minUsers', 4)),
  },
];

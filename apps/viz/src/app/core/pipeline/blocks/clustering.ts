import { type CodeGraph, type CodeNode, TYPE_KINDS } from '../../graph/code-graph';
import { type BlockDefinition, type BlockOutput, numberParam, textParam } from '../block';
import { ancestorWhere, mergeNodes } from '../graph-ops';
import { WeightedGraph, communityCount } from '../louvain';

const ISOLATED = 'isolated';

/**
 * The cluster of a node that no usage link reaches (a folder, a file, a class...): the one most of what it contains
 * belongs to, so that structure sits with its content rather than in a cluster of its own.
 */
function inheritFromContents(graph: CodeGraph, own: ReadonlyMap<string, string>): (id: string) => string {
  const children = new Map<string, string[]>();
  for (const edge of graph.edges) if (edge.kind === 'contains') children.set(edge.source, [...(children.get(edge.source) ?? []), edge.target]);
  const known = new Map<string, string>();
  const resolve = (id: string, seen: ReadonlySet<string>): string => {
    const direct = own.get(id) ?? known.get(id);
    if (direct !== undefined) return direct;
    const votes = new Map<string, number>();
    for (const child of children.get(id) ?? []) {
      if (seen.has(child)) continue;
      const cluster = resolve(child, new Set([...seen, id]));
      if (cluster !== ISOLATED) votes.set(cluster, (votes.get(cluster) ?? 0) + 1);
    }
    const [winner] = [...votes].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0] ?? [ISOLATED];
    known.set(id, winner);
    return winner;
  };
  return (id) => resolve(id, new Set());
}

/** Names `c1`, `c2`... by decreasing size, written to the `cluster` attribute of every node. */
function communities(graph: CodeGraph, resolution: number): BlockOutput {
  const index = new Map<string, number>();
  const linked = new Set<string>();
  for (const edge of graph.edges) {
    if (edge.kind === 'contains') continue;
    linked.add(edge.source);
    linked.add(edge.target);
  }
  for (const node of graph.nodes) if (linked.has(node.id)) index.set(node.id, index.size);

  const links = new WeightedGraph(index.size);
  for (const edge of graph.edges) {
    const source = index.get(edge.source);
    const target = index.get(edge.target);
    if (edge.kind !== 'contains' && source !== undefined && target !== undefined) {
      links.addEdge(source, target, edge.count ?? 1);
    }
  }

  const partition = links.communities(resolution);
  const sizes = new Array<number>(communityCount(partition)).fill(0);
  for (const community of partition) sizes[community]++;
  const rank = sizes.map((size, community) => [community, size] as const).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const names = new Map(rank.map(([community], position) => [community, `c${position + 1}`] as const));

  const own = new Map<string, string>();
  for (const [id, position] of index) own.set(id, names.get(partition[position]) ?? ISOLATED);
  const inherited = inheritFromContents(graph, own);
  const nodes = graph.nodes.map((node): CodeNode => ({ ...node, attrs: { ...node.attrs, cluster: own.get(node.id) ?? inherited(node.id) } }));
  const quality = links.modularity(partition, resolution);
  return { graph: { ...graph, nodes }, info: `${sizes.length} clusters, modularity ${quality.toFixed(2)}` };
}

const communitiesBlock: BlockDefinition = {
  type: 'communities',
  label: 'Detect communities',
  group: 'cluster',
  description:
    'Finds densely linked groups of nodes (Louvain) and stores them in the `cluster` attribute: ' +
    'colour or collapse by it afterwards.',
  defaults: { resolution: 1 },
  fields: [{ key: 'resolution', label: 'Resolution (higher: more, smaller groups)', kind: 'number', min: 0.1, max: 5, step: 0.1 }],
  apply: (graph, params) => communities(graph, numberParam(params, 'resolution', 1)),
};

const GROUPING = [
  { value: 'cluster', label: 'cluster (after "Detect communities")' },
  { value: 'module', label: 'module (lift members to their module)' },
  { value: 'type', label: 'type (lift members to their class, interface or enum)' },
  { value: 'kind', label: 'kind of node' },
  { value: 'file', label: 'source file' },
] as const;

/** Id the node is merged into, `null` to leave it alone. */
function groupOf(by: string, node: CodeNode, byId: ReadonlyMap<string, CodeNode>): string | null {
  switch (by) {
    case 'cluster':
      return typeof node.attrs?.['cluster'] === 'string' ? `cluster.${node.attrs['cluster']}` : null;
    case 'kind':
      return `kind.${node.kind}`;
    case 'file':
      return node.loc ? `file.${node.loc.file.replace(/\.[^./]+$/, '').replaceAll('/', '.')}` : null;
    case 'module':
      return ancestorWhere(node, byId, (candidate) => candidate.kind === 'module')?.id ?? null;
    case 'type':
      return ancestorWhere(node, byId, (candidate) => TYPE_KINDS.has(candidate.kind))?.id ?? null;
    default:
      return null;
  }
}

const contract: BlockDefinition = {
  type: 'contract',
  label: 'Collapse groups',
  group: 'cluster',
  description: 'Merges the nodes sharing a property into one node; links between them disappear, the others are summed.',
  defaults: { by: 'module' },
  fields: [{ key: 'by', label: 'Group by', kind: 'select', options: GROUPING }],
  apply: (graph, params) => {
    const by = textParam(params, 'by', 'module');
    const byId = new Map(graph.nodes.map((node) => [node.id, node] as const));
    const target = new Map(graph.nodes.map((node) => [node.id, groupOf(by, node, byId) ?? node.id] as const));
    return mergeNodes(
      graph,
      (node) => target.get(node.id) ?? node.id,
      (id, members): CodeNode => ({
        id,
        kind: 'module',
        name: id.split('.').pop() ?? id,
        parent: null,
        attrs: { members: members.length },
      }),
    );
  },
};

export const CLUSTER_BLOCKS: readonly BlockDefinition[] = [communitiesBlock, contract];

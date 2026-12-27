import { type CodeEdge, type CodeGraph, type CodeNode, TYPE_KINDS } from '../../../graph/model/code-graph';
import { type BlockDefinition, type BlockOutput, numberParam, textParam } from '../block';
import { isIsolated } from './cluster-titles';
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
      if (!isIsolated(cluster)) votes.set(cluster, (votes.get(cluster) ?? 0) + 1);
    }
    const [winner] = [...votes].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0] ?? [ISOLATED];
    known.set(id, winner);
    return winner;
  };
  return (id) => resolve(id, new Set());
}

/** An isolated node stays with the project it belongs to, so the ones of every project do not pile up in a single place. */
function keptWithProject(cluster: string, node: CodeNode): string {
  const project = node.attrs?.['project'];
  return cluster === ISOLATED && typeof project === 'string' ? `${ISOLATED}.${project}` : cluster;
}

/** Names `c1`, `c2`... by decreasing size, written to the `cluster` attribute of every node. */
function communities(graph: CodeGraph, resolution: number, subResolution: number): BlockOutput {
  const index = new Map<string, number>();
  const linked = new Set<string>();
  // a cluster never spans two sub-projects: the links between them do not bring nodes together
  const projectOf = new Map(graph.nodes.map((node) => [node.id, node.attrs?.['project']] as const));
  const sameProject = (edge: CodeEdge): boolean => projectOf.get(edge.source) === projectOf.get(edge.target);
  for (const edge of graph.edges) {
    if (edge.kind === 'contains' || !sameProject(edge)) continue;
    linked.add(edge.source);
    linked.add(edge.target);
  }
  for (const node of graph.nodes) if (linked.has(node.id)) index.set(node.id, index.size);

  const links = new WeightedGraph(index.size);
  for (const edge of graph.edges) {
    const source = index.get(edge.source);
    const target = index.get(edge.target);
    if (edge.kind !== 'contains' && sameProject(edge) && source !== undefined && target !== undefined) {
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
  const subOf = subCommunities(graph, index, partition, names, subResolution);
  const inherited = inheritFromContents(graph, own);
  const nodes = graph.nodes.map((node): CodeNode => {
    const sub = subOf.get(node.id);
    return { ...node, attrs: { ...node.attrs, cluster: keptWithProject(own.get(node.id) ?? inherited(node.id), node), ...(sub === undefined ? {} : { subcluster: sub }) } };
  });
  const quality = links.modularity(partition, resolution);
  return { graph: { ...graph, nodes }, info: `${sizes.length} clusters, modularity ${quality.toFixed(2)}` };
}

/** Communities below this many nodes are not cut into sub-communities. */
const MIN_TO_SPLIT = 12;

/**
 * The communities inside each community: the nodes that use one another most within it, named `c3.s1`, `c3.s2`... by
 * decreasing size. A community that stays whole has none.
 */
function subCommunities(graph: CodeGraph, index: ReadonlyMap<string, number>, partition: readonly number[], names: ReadonlyMap<number, string>, resolution: number): Map<string, string> {
  const members = new Map<number, string[]>();
  for (const [id, position] of index) {
    const list = members.get(partition[position]);
    if (list) list.push(id);
    else members.set(partition[position], [id]);
  }
  const edgesOf = new Map<string, [string, number][]>();
  for (const edge of graph.edges) {
    if (edge.kind === 'contains') continue;
    for (const [from, to] of [[edge.source, edge.target], [edge.target, edge.source]] as const) {
      const list = edgesOf.get(from);
      if (list) list.push([to, edge.count ?? 1]);
      else edgesOf.set(from, [[to, edge.count ?? 1]]);
    }
  }

  const result = new Map<string, string>();
  for (const [community, ids] of members) {
    if (ids.length < MIN_TO_SPLIT) continue;
    const local = new Map(ids.map((id, position) => [id, position] as const));
    const links = new WeightedGraph(ids.length);
    for (const id of ids) {
      for (const [other, weight] of edgesOf.get(id) ?? []) {
        const to = local.get(other);
        if (to !== undefined && local.get(id)! < to) links.addEdge(local.get(id)!, to, weight);
      }
    }
    const parts = links.communities(resolution);
    const sizes = new Array<number>(communityCount(parts)).fill(0);
    for (const part of parts) sizes[part]++;
    if (sizes.length < 2) continue;
    const rank = sizes.map((size, part) => [part, size] as const).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const label = new Map(rank.map(([part], position) => [part, `${names.get(community) ?? ISOLATED}.s${position + 1}`] as const));
    ids.forEach((id, position) => result.set(id, label.get(parts[position])!));
  }
  return result;
}

const communitiesBlock: BlockDefinition = {
  type: 'communities',
  label: 'Detect communities',
  group: 'cluster',
  description:
    'Finds densely linked groups of nodes (Louvain) and stores them in the `cluster` attribute: ' +
    'colour or collapse by it afterwards.',
  defaults: { resolution: 1, subResolution: 1 },
  fields: [
    { key: 'resolution', label: 'Resolution (higher: more, smaller groups)', kind: 'number', min: 0.1, max: 5, step: 0.1 },
    { key: 'subResolution', label: 'Resolution inside a group (sub-clusters)', kind: 'number', min: 0.1, max: 5, step: 0.1 },
  ],
  apply: (graph, params) => communities(graph, numberParam(params, 'resolution', 1), numberParam(params, 'subResolution', 1)),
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

import { nameClusters } from '../../cluster/cluster-names';
import type { CodeGraph, CodeNode } from '../../graph/code-graph';
import { type BlockDefinition, type BlockOutput, booleanParam, listParam } from '../block';
import { keepNodes, mergeNodes } from '../graph-ops';
import { cardAttrs } from './cards';

const MEMBER_KINDS = ['field', 'variable', 'constant', 'function', 'method', 'class', 'interface', 'enum'];
const USE_KINDS = ['calls', 'reads', 'writes', 'type_of', 'extends', 'implements'];
const DATA_KINDS = new Set(['field', 'variable', 'constant', 'class', 'interface', 'enum']);

export interface ApiOptions {
  memberKinds: ReadonlySet<string>;
  useKinds: ReadonlySet<string>;
  internals: boolean;
}

export interface ApiResult {
  graph: CodeGraph;
  clusters: number;
  exposed: number;
  members: number;
}

interface Exposure {
  uses: number;
  consumers: Set<string>;
}

const clusterOf = (node: CodeNode): string | null => {
  const cluster = node.attrs?.['cluster'];
  return typeof cluster === 'string' && cluster !== 'isolated' ? cluster : null;
};

/** What each member of a cluster is used for from the other clusters: the uses and who makes them. */
function exposures(graph: CodeGraph, clusters: ReadonlyMap<string, string>, members: ReadonlySet<string>, useKinds: ReadonlySet<string>): Map<string, Exposure> {
  const result = new Map<string, Exposure>();
  for (const edge of graph.edges) {
    if (!useKinds.has(edge.kind) || !members.has(edge.target)) continue;
    const from = clusters.get(edge.source);
    const to = clusters.get(edge.target);
    if (from === undefined || to === undefined || from === to) continue;
    const exposure = result.get(edge.target) ?? { uses: 0, consumers: new Set<string>() };
    exposure.uses += edge.count ?? 1;
    exposure.consumers.add(from);
    result.set(edge.target, exposure);
  }
  return result;
}

/**
 * Finds, for every cluster, the members the other clusters use: its real interface. A cluster becomes two cards, the
 * `api` one listing what is exposed (the most used first) and the `internal` one holding the rest, so that the links
 * between clusters all end on an API.
 */
export function materializeApis(graph: CodeGraph, options: ApiOptions): ApiResult {
  const clusters = new Map<string, string>();
  const members = new Set<string>();
  const naming = new Map<string, string[]>();
  for (const node of graph.nodes) {
    const cluster = clusterOf(node);
    if (cluster === null) continue;
    clusters.set(node.id, cluster);
    naming.set(cluster, [...(naming.get(cluster) ?? []), node.id]);
    if (options.memberKinds.has(node.kind) && node.origin !== 'external') members.add(node.id);
  }
  const exposed = exposures(graph, clusters, members, options.useKinds);
  if (exposed.size === 0) return { graph, clusters: 0, exposed: 0, members: members.size };

  const names = nameClusters(naming);
  const given = new Map(graph.nodes.flatMap((node) => (typeof node.attrs?.['clusterName'] === 'string' && clusterOf(node) !== null ? [[clusterOf(node) as string, node.attrs['clusterName'] as string] as const] : [])));
  const titleOf = (cluster: string): string => given.get(cluster) ?? names.get(cluster) ?? `cluster ${cluster}`;

  const byCluster = new Map<string, { api: CodeNode[]; internal: CodeNode[] }>();
  for (const node of graph.nodes) {
    if (!members.has(node.id)) continue;
    const cluster = clusters.get(node.id) as string;
    const group = byCluster.get(cluster) ?? { api: [], internal: [] };
    (exposed.has(node.id) ? group.api : group.internal).push(node);
    byCluster.set(cluster, group);
  }

  const idOf = (node: CodeNode): string => {
    if (!members.has(node.id)) return node.id;
    return `${exposed.has(node.id) ? 'api' : 'internal'}.${clusters.get(node.id)}`;
  };
  const merged = mergeNodes(graph, idOf, (id, group): CodeNode => {
    const cluster = clusters.get(group[0].id) as string;
    const isApi = id.startsWith('api.');
    const title = titleOf(cluster);
    const stereotype = isApi ? 'api' : 'internal';
    // the most used from outside first: the listing sorts by `uses`
    const listed = group.map((node): CodeNode => (isApi ? { ...node, attrs: { ...node.attrs, uses: exposed.get(node.id)?.uses ?? 0 } } : node));
    const data = listed.filter((node) => DATA_KINDS.has(node.kind));
    const operations = listed.filter((node) => !DATA_KINDS.has(node.kind));
    const total = (byCluster.get(cluster)?.api.length ?? 0) + (byCluster.get(cluster)?.internal.length ?? 0);
    const consumers = new Set(group.flatMap((node) => [...(exposed.get(node.id)?.consumers ?? [])]));
    return {
      id,
      kind: isApi ? 'interface' : 'class',
      name: title,
      parent: null,
      origin: 'internal',
      attrs: {
        cluster,
        ...(group[0].attrs?.['project'] === undefined ? {} : { project: group[0].attrs['project'] }),
        ...cardAttrs(title, stereotype, data, operations, 'used'),
        surface: Math.round(((byCluster.get(cluster)?.api.length ?? 0) / total) * 100),
        ...(isApi ? { consumers: consumers.size } : {}),
      },
    };
  });
  const result = options.internals ? merged : keepNodes(merged, (node) => !node.id.startsWith('internal.'));
  return { graph: result, clusters: [...byCluster.values()].filter((group) => group.api.length > 0).length, exposed: exposed.size, members: members.size };
}

const clusterApi: BlockDefinition = {
  type: 'cluster-api',
  label: 'Cluster APIs',
  group: 'transform',
  description:
    'Finds what each cluster offers to the others: the members used from another cluster. Each cluster becomes an "api" card listing them ' +
    '(the most used from outside first) and an "internal" card holding the rest, so every link between clusters ends on an API. ' +
    'The surface of a card is the share of the cluster that is exposed. Run it after the communities.',
  defaults: { kinds: MEMBER_KINDS, uses: USE_KINDS, internals: true },
  fields: [
    { key: 'kinds', label: 'Members that can be exposed', kind: 'multi', options: MEMBER_KINDS.map((value) => ({ value, label: value })) },
    { key: 'uses', label: 'Links that make a use', kind: 'multi', options: USE_KINDS.map((value) => ({ value, label: value })) },
    { key: 'internals', label: 'Draw the internal card', kind: 'boolean' },
  ],
  apply: (graph, params): BlockOutput => {
    const result = materializeApis(graph, { memberKinds: new Set(listParam(params, 'kinds')), useKinds: new Set(listParam(params, 'uses')), internals: booleanParam(params, 'internals', true) });
    return {
      graph: result.graph,
      info: result.clusters === 0 ? 'no API between clusters (run the communities first)' : `${result.clusters} APIs · ${result.exposed} of ${result.members} members exposed`,
    };
  },
};

export const CLUSTER_API_BLOCKS: readonly BlockDefinition[] = [clusterApi];

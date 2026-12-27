import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { type BlockDefinition, type BlockOutput, booleanParam, numberParam } from '../block';
import { WeightedGraph } from '../louvain';
import { isRelation } from '../../../graph/model/domain';

/** The key of the group of the tables that refer to nothing and that nothing refers to, in a schema. */
const STANDALONE = 'standalone';

export interface TableGroups {
  graph: CodeGraph;
  groups: number;
}

/**
 * Groups the tables that foreign keys bind tightly (Louvain communities over the references, weighed by the columns
 * of the keys), within each schema unless told otherwise. A group is named after its most referenced table (the most linked among equals), its schema
 * after it when there are several; the tables bound to nothing make one group of their own per schema. A group of a
 * single table is none: that table is in no cluster.
 */
export function groupTables(graph: CodeGraph, resolution = 1, bySchema = true): TableGroups {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const tableOf = (id: string): CodeNode | undefined => {
    const node = nodes.get(id);
    if (!node) return undefined;
    return isRelation(node) ? node : node.parent ? tableOf(node.parent) : undefined;
  };
  const schemaOf = (table: CodeNode): string => (bySchema ? (table.parent ? (nodes.get(table.parent)?.name ?? table.parent) : table.id.split('::')[0]) : '');
  const tables = graph.nodes.filter(isRelation);
  if (tables.length === 0) return { graph, groups: 0 };

  const index = new Map(tables.map((table, at) => [table.id, at] as const));
  const links = new WeightedGraph(tables.length);
  const referred = new Array<number>(tables.length).fill(0);
  const degree = new Array<number>(tables.length).fill(0);
  const bound = new Array<boolean>(tables.length).fill(false);
  for (const edge of graph.edges) {
    if (edge.kind !== 'references') continue;
    const [from, to] = [tableOf(edge.source), tableOf(edge.target)];
    if (!from || !to) continue;
    const [a, b] = [index.get(from.id)!, index.get(to.id)!];
    bound[a] = bound[b] = true;
    referred[b] += edge.count ?? 1;
    degree[a] += edge.count ?? 1;
    degree[b] += edge.count ?? 1;
    if (a !== b && schemaOf(from) === schemaOf(to)) links.addEdge(a, b, edge.count ?? 1);
  }
  const community = links.communities(resolution);

  const keyOf = tables.map((table, at) => `${schemaOf(table) || 'all'}.${bound[at] ? community[at] : STANDALONE}`);
  const named = new Map<string, number>();
  tables.forEach((_, at) => {
    const best = named.get(keyOf[at]);
    if (best === undefined || referred[at] > referred[best] || (referred[at] === referred[best] && degree[at] > degree[best])) named.set(keyOf[at], at);
  });
  const nameOf = (key: string): string => {
    const schema = bySchema ? key.slice(0, key.lastIndexOf('.')) : '';
    const head = key.endsWith(`.${STANDALONE}`) ? 'standalone tables' : (tables[named.get(key)!].name ?? tables[named.get(key)!].id);
    return bySchema && new Set(tables.map(schemaOf)).size > 1 ? `${head} (${schema})` : head;
  };

  // a group of one table is no cluster: a sphere around a single card says nothing
  const sizes = new Map<string, number>();
  for (const key of keyOf) sizes.set(key, (sizes.get(key) ?? 0) + 1);
  const clusterOfTable = new Map(tables.flatMap((table, at) => ((sizes.get(keyOf[at]) ?? 0) > 1 ? [[table.id, keyOf[at]] as const] : [])));
  const result = graph.nodes.map((node) => {
    const table = tableOf(node.id);
    const key = table && clusterOfTable.get(table.id);
    // the cluster is its name: the viewer shows a cluster by the value of its attribute
    return key === undefined ? node : { ...node, attrs: { ...node.attrs, cluster: nameOf(key), clusterName: nameOf(key) } };
  });
  return { graph: { ...graph, nodes: result }, groups: new Set(clusterOfTable.values()).size };
}

const tableGroups: BlockDefinition = {
  type: 'table-groups',
  label: 'Group related tables',
  group: 'cluster',
  description:
    'Puts the tables that foreign keys bind tightly in one cluster (communities of the references, weighed by the columns ' +
    'of the keys), within each schema unless told otherwise. A cluster is named after its most referenced table.',
  defaults: { resolution: 1, bySchema: true },
  fields: [
    { key: 'resolution', label: 'Resolution (higher: more, smaller groups)', kind: 'number', min: 0.1, max: 5, step: 0.1 },
    { key: 'bySchema', label: 'Keep the schemas apart', kind: 'boolean' },
  ],
  apply: (graph, params): BlockOutput => {
    const result = groupTables(graph, numberParam(params, 'resolution', 1), booleanParam(params, 'bySchema', true));
    return { graph: result.graph, info: result.groups === 0 ? 'no table (not a data model)' : `${result.groups} groups of tables` };
  },
};

export const TABLE_GROUP_BLOCKS: readonly BlockDefinition[] = [tableGroups];

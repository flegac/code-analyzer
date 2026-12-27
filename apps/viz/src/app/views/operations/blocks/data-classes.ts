import { isIsolated } from './cluster-titles';
import { nameClusters } from '../../../layout/clusters/operations/cluster-names';
import type { AttrValue, CodeGraph, CodeNode, NodeKind } from '../../../graph/model/code-graph';
import { CLUSTER_CARD_KINDS, NAME_SEPARATOR, cardSizeInRadii, dataName, displacementOf, operationName, sectionRows } from '../../../graph/model/data-class';
import { type BlockDefinition, type BlockOutput, listParam } from '../block';
import { mergeNodes } from '../graph-ops';

const DEFAULT_DATA = ['field', 'variable', 'constant', 'enum'];
const DEFAULT_OPERATIONS = ['function', 'method'];
/** What names a cluster when the graph says nothing more: its data and its operations. */
const NAMING_KINDS: readonly NodeKind[] = ['field', 'variable', 'constant', 'enum', 'function', 'method'];

type Role = 'data' | 'operation';

const clusterOf = (node: CodeNode): string | null => {
  const cluster = node.attrs?.['cluster'];
  return typeof cluster === 'string' && !isIsolated(cluster) ? cluster : null;
};
const subclusterOf = (node: CodeNode): string => {
  const sub = node.attrs?.['subcluster'];
  return typeof sub === 'string' ? sub : '';
};
const usesOf = (node: CodeNode): number => Number(node.attrs?.['uses'] ?? 0);

/** The names the clusters and their groups were given (by the structure of the code), over the ones found in what they hold. */
function givenNames(graph: CodeGraph): { clusters: Map<string, string>; groups: Map<string, string> } {
  const clusters = new Map<string, string>();
  const groups = new Map<string, string>();
  for (const node of graph.nodes) {
    const cluster = clusterOf(node);
    if (cluster === null) continue;
    const name = node.attrs?.['clusterName'];
    const sub = node.attrs?.['subclusterName'];
    if (typeof name === 'string') clusters.set(cluster, name);
    if (typeof sub === 'string') groups.set(`${cluster}\u0000${subclusterOf(node)}`, sub);
  }
  return { clusters, groups };
}

/** The attributes listing the members of a card in one section, the most used first. */
export function listing(members: readonly CodeNode[], role: Role, order: 'used' | 'declared'): Record<string, AttrValue> {
  const sorted = [...members].sort((a, b) =>
    order === 'used' ? usesOf(b) - usesOf(a) || a.id.localeCompare(b.id) : (a.loc?.line ?? 0) - (b.loc?.line ?? 0) || a.id.localeCompare(b.id),
  );
  if (sorted.length === 0) return {};
  const names = sorted.map((member) => (role === 'data' ? dataName(member.id) : operationName(member.id)));
  const ids = sorted.map((member) => member.id).join(NAME_SEPARATOR);
  const away = displacementOf(sorted.map((member) => member.id)).away.join(NAME_SEPARATOR);
  return role === 'data'
    ? { dataNames: names.join(NAME_SEPARATOR), dataIds: ids, dataAway: away, members: sorted.length }
    : { operationNames: names.join(NAME_SEPARATOR), operationIds: ids, operationAway: away, operations: sorted.length };
}

/** Rows and widest line of a card holding these members, as the attributes the layout reads. */
export function sizing(title: string, stereotype: string | null, data: readonly CodeNode[], operations: readonly CodeNode[]): Record<string, AttrValue> {
  const names = [...data.map((member) => dataName(member.id)), ...operations.map((member) => operationName(member.id))];
  const widest = Math.max((stereotype?.length ?? 0) + 2, ...names.slice(0, 40).map((name) => name.length), data.length > 12 || operations.length > 12 ? 9 : 0);
  const { width, height } = cardSizeInRadii(widest, [sectionRows(data.length), sectionRows(operations.length)], stereotype !== null, title.length);
  return { cardWidth: +width.toFixed(2), cardHeight: +height.toFixed(2) };
}

/** The place in the flow of data (see the `data-flow` block) a card takes: the mean of its members', when they have one. */
function stageOf(members: readonly CodeNode[]): { stage?: number } {
  const stages = members.map((member) => member.attrs?.['stage']).filter((stage): stage is number => typeof stage === 'number');
  return stages.length === 0 ? {} : { stage: Number((stages.reduce((sum, stage) => sum + stage, 0) / stages.length).toFixed(3)) };
}

/**
 * Gathers the data of every cluster (and of every sub-cluster, when there are several groups) into one node of kind
 * `model`, like the class the data would make, and its operations into one node of kind `service`: titled with the name
 * of the cluster (numbered when it has several groups), each lists what it holds. The uses of the members become uses of
 * the card, summed: a cluster is then two nodes and the links between them.
 */
export function gatherDataClasses(
  graph: CodeGraph,
  dataKinds: ReadonlySet<string>,
  operationKinds: ReadonlySet<string> = new Set(),
): { graph: CodeGraph; classes: number; gathered: number } {
  const roleOf = (node: CodeNode): Role | null => {
    if (clusterOf(node) === null) return null;
    if (dataKinds.has(node.kind)) return 'data';
    return operationKinds.has(node.kind) ? 'operation' : null;
  };
  const naming = new Map<string, string[]>();
  const sizes = new Map<string, Map<string, number>>();
  for (const node of graph.nodes) {
    const cluster = clusterOf(node);
    if (cluster === null) continue;
    if (NAMING_KINDS.includes(node.kind)) naming.set(cluster, [...(naming.get(cluster) ?? []), node.id]);
    if (roleOf(node) === null) continue;
    const groups = sizes.get(cluster) ?? new Map<string, number>();
    groups.set(subclusterOf(node), (groups.get(subclusterOf(node)) ?? 0) + 1);
    sizes.set(cluster, groups);
  }
  if (sizes.size === 0) return { graph, classes: 0, gathered: 0 };

  const names = nameClusters(naming);
  const given = givenNames(graph);
  const titles = new Map<string, string>();
  for (const [cluster, groups] of sizes) {
    const base = given.clusters.get(cluster) ?? names.get(cluster) ?? `cluster ${cluster}`;
    const ordered = [...groups].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    ordered.forEach(([sub], index) => titles.set(`${cluster}\u0000${sub}`, given.groups.get(`${cluster}\u0000${sub}`) ?? (ordered.length === 1 ? base : `${base} ${index + 1}`)));
  }

  const idOf = (node: CodeNode): string => {
    const cluster = clusterOf(node) as string;
    const sub = subclusterOf(node);
    return `${roleOf(node) === 'data' ? 'model' : 'service'}.${cluster}${sub === '' ? '' : `.${sub}`}`;
  };
  let gathered = 0;
  const merged = mergeNodes(
    graph,
    (node) => (roleOf(node) === null ? node.id : idOf(node)),
    (id, members): CodeNode => {
      gathered += members.length;
      const first = members[0];
      const cluster = clusterOf(first) as string;
      const sub = subclusterOf(first);
      const title = titles.get(`${cluster}\u0000${sub}`) ?? id;
      const role = roleOf(first) as Role;
      const stereotype = role === 'data' ? 'data' : 'service';
      const rows = sectionRows(members.length);
      return {
        id,
        kind: role === 'data' ? 'model' : 'service',
        name: title,
        parent: null,
        attrs: {
          cluster,
          ...(sub === '' ? {} : { subcluster: sub }),
          ...(typeof first.attrs?.['clusterName'] === 'string' ? { clusterName: first.attrs['clusterName'] } : {}),
          ...(typeof first.attrs?.['subclusterName'] === 'string' ? { subclusterName: first.attrs['subclusterName'] } : {}),
          ...(first.attrs?.['project'] === undefined ? {} : { project: first.attrs['project'] }),
          title,
          stereotype,
          ...listing(members, role, 'used'),
          uses: members.reduce((sum, member) => sum + usesOf(member), 0),
          displacement: +displacementOf(members.map((member) => member.id)).weight.toFixed(3),
          ...stageOf(members),
          // the room the spheres keep for it, in nodes: as many as the rows of its card
          occupies: rows + 1,
          ...(role === 'data' ? sizing(title, stereotype, members, []) : sizing(title, stereotype, [], members)),
        },
      };
    },
  );
  return { graph: merged, classes: merged.nodes.filter((node) => CLUSTER_CARD_KINDS.has(node.kind)).length, gathered };
}

const dataClasses: BlockDefinition = {
  type: 'data-classes',
  label: 'Cluster classes',
  group: 'transform',
  description:
    'Gathers each cluster into two virtual classes, like UML cards: the data (the name of the cluster on top, the data listed below) ' +
    'and the operations (a service class listing them). A cluster with several groups gets one pair per group, numbered; the uses of the ' +
    'members become uses of the cards. Run it after the communities: it shows what a model made of these clusters would look like.',
  defaults: { kinds: DEFAULT_DATA, operations: DEFAULT_OPERATIONS },
  fields: [
    { key: 'kinds', label: 'Data gathered in the data class', kind: 'multi', options: DEFAULT_DATA.map((value) => ({ value, label: value })) },
    { key: 'operations', label: 'Operations gathered in the service class', kind: 'multi', options: DEFAULT_OPERATIONS.map((value) => ({ value, label: value })) },
  ],
  apply: (graph, params): BlockOutput => {
    const { graph: result, classes, gathered } = gatherDataClasses(graph, new Set(listParam(params, 'kinds')), new Set(listParam(params, 'operations')));
    return { graph: result, info: classes === 0 ? 'no cluster to gather' : `${gathered} nodes in ${classes} classes` };
  },
};

export const DATA_CLASS_BLOCKS: readonly BlockDefinition[] = [dataClasses];

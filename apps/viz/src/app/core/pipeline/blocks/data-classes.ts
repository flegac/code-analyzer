import { nameClusters } from '../../cluster/cluster-names';
import type { CodeGraph, CodeNode, NodeKind } from '../../graph/code-graph';
import { CARD_LINES, NAME_SEPARATOR, dataName } from '../../graph/data-class';
import { type BlockDefinition, type BlockOutput, listParam } from '../block';
import { mergeNodes } from '../graph-ops';

const DEFAULT_KINDS = ['field', 'variable', 'constant', 'enum'];
/** What each data class holds when the graph says nothing more: the data and the operations name a cluster. */
const NAMING_KINDS: readonly NodeKind[] = ['field', 'variable', 'constant', 'enum', 'function', 'method'];

const clusterOf = (node: CodeNode): string | null => {
  const cluster = node.attrs?.['cluster'];
  return typeof cluster === 'string' && cluster !== 'isolated' ? cluster : null;
};
const subclusterOf = (node: CodeNode): string => {
  const sub = node.attrs?.['subcluster'];
  return typeof sub === 'string' ? sub : '';
};

/**
 * Gathers the data of every cluster (and of every sub-cluster, when there are several groups) into one node of kind
 * `model`, like the class the data would make: titled with the name of the cluster (numbered when it has several), it
 * holds the names of its data in `dataNames`. The uses of the data become uses of the class, summed.
 */
export function gatherDataClasses(graph: CodeGraph, dataKinds: ReadonlySet<string>): { graph: CodeGraph; classes: number; gathered: number } {
  const isData = (node: CodeNode) => dataKinds.has(node.kind) && clusterOf(node) !== null;
  const naming = new Map<string, string[]>();
  const sizes = new Map<string, Map<string, number>>();
  for (const node of graph.nodes) {
    const cluster = clusterOf(node);
    if (cluster === null || !NAMING_KINDS.includes(node.kind)) continue;
    naming.set(cluster, [...(naming.get(cluster) ?? []), node.id]);
    if (!isData(node)) continue;
    const groups = sizes.get(cluster) ?? new Map<string, number>();
    groups.set(subclusterOf(node), (groups.get(subclusterOf(node)) ?? 0) + 1);
    sizes.set(cluster, groups);
  }
  if (sizes.size === 0) return { graph, classes: 0, gathered: 0 };

  const names = nameClusters(naming);
  const titles = new Map<string, string>();
  for (const [cluster, groups] of sizes) {
    const base = names.get(cluster) ?? `cluster ${cluster}`;
    const ordered = [...groups].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    ordered.forEach(([sub], index) => titles.set(`${cluster}\u0000${sub}`, ordered.length === 1 ? base : `${base} ${index + 1}`));
  }

  const idOf = (node: CodeNode): string => {
    const cluster = clusterOf(node) as string;
    const sub = subclusterOf(node);
    return sub === '' ? `model.${cluster}` : `model.${cluster}.${sub}`;
  };
  let gathered = 0;
  const merged = mergeNodes(
    graph,
    (node) => (isData(node) ? idOf(node) : node.id),
    (id, members): CodeNode => {
      gathered += members.length;
      const first = members[0];
      const uses = (node: CodeNode) => Number(node.attrs?.['uses'] ?? 0);
      const ordered = [...members].sort((a, b) => uses(b) - uses(a) || a.id.localeCompare(b.id));
      const cluster = clusterOf(first) as string;
      const sub = subclusterOf(first);
      const title = titles.get(`${cluster}\u0000${sub}`) ?? id;
      return {
        id,
        kind: 'model',
        name: title,
        parent: null,
        attrs: {
          cluster,
          ...(sub === '' ? {} : { subcluster: sub }),
          title,
          dataNames: ordered.map((member) => dataName(member.id)).join(NAME_SEPARATOR),
          dataIds: ordered.map((member) => member.id).join(NAME_SEPARATOR),
          members: members.length,
          uses: members.reduce((sum, member) => sum + uses(member), 0),
          // the room the spheres keep for it, in nodes: the data it stands for, as many as its card shows
          occupies: Math.min(members.length, CARD_LINES) + 1,
        },
      };
    },
  );
  return { graph: merged, classes: merged.nodes.filter((node) => node.kind === 'model').length, gathered };
}

const dataClasses: BlockDefinition = {
  type: 'data-classes',
  label: 'Data classes',
  group: 'transform',
  description:
    'Gathers the data of each cluster into one virtual class, titled with the name of the cluster (numbered when the cluster holds several ' +
    'groups of data) and listing the data it holds; the uses of the data become uses of the class. Run it after the communities: it shows ' +
    'what a model made of these clusters would look like.',
  defaults: { kinds: DEFAULT_KINDS },
  fields: [
    {
      key: 'kinds',
      label: 'Kinds of node gathered',
      kind: 'multi',
      options: DEFAULT_KINDS.map((value) => ({ value, label: value })),
    },
  ],
  apply: (graph, params): BlockOutput => {
    const { graph: result, classes, gathered } = gatherDataClasses(graph, new Set(listParam(params, 'kinds')));
    return { graph: result, info: classes === 0 ? 'no cluster to gather data in' : `${gathered} data nodes in ${classes} classes` };
  },
};

export const DATA_CLASS_BLOCKS: readonly BlockDefinition[] = [dataClasses];

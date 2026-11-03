import type { CodeNode } from '../../graph/code-graph';
import { type BlockDefinition, type BlockOutput, listParam, numberParam } from '../block';
import { DEFAULT_DETAIL, DETAIL_PRESETS } from '../detail';
import { ancestorIds, detailCut } from '../../graph/detail-cut';
import { keepEdges, keepNodes, mergeNodes } from '../graph-ops';

/** The cluster most of what each closed node stands for belongs to: a folder stays with its content, not in no cluster. */
function dominantClusters(nodes: readonly CodeNode[], coverOf: ReadonlyMap<string, string>): Map<string, string> {
  const votes = new Map<string, Map<string, number>>();
  for (const node of nodes) {
    const cluster = node.attrs?.['cluster'];
    const cover = coverOf.get(node.id) ?? node.id;
    if (typeof cluster !== 'string' || cluster === 'isolated') continue;
    const counts = votes.get(cover) ?? new Map<string, number>();
    counts.set(cluster, (counts.get(cluster) ?? 0) + 1);
    votes.set(cover, counts);
  }
  return new Map([...votes].map(([cover, counts]) => [cover, [...counts].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0][0]] as const));
}

const autoDetail: BlockDefinition = {
  type: 'auto-detail',
  label: 'Level of detail',
  group: 'filter',
  description:
    'Keeps at most N nodes: it opens the folders level by level, the biggest first, and what stays closed stands for ' +
    'everything below it (see `members`). Whatever the size of the graph, it stays workable. 0: no limit.',
  defaults: { budget: DEFAULT_DETAIL },
  fields: [
    {
      key: 'budget',
      label: 'Most nodes shown (0: no limit)',
      kind: 'number',
      min: 0,
      max: 50000,
      step: 100,
    },
  ],
  apply: (graph, params): BlockOutput => {
    const budget = numberParam(params, 'budget', DEFAULT_DETAIL);
    const cut = detailCut(graph.nodes.map((node) => node.id), budget);
    if (cut.members.size === 0) return { graph, info: budget > 0 ? 'everything fits' : 'no limit' };

    const clusters = dominantClusters(graph.nodes, cut.coverOf);
    const merged = mergeNodes(
      graph,
      (node) => cut.coverOf.get(node.id) ?? node.id,
      (id): CodeNode => ({ id, kind: 'package', name: id.split('.').pop() ?? id, parent: null }),
    );
    const nodes = merged.nodes.map((node) => {
      const members = cut.members.get(node.id);
      if (members === undefined) return node;
      const cluster = clusters.get(node.id);
      return { ...node, attrs: { ...node.attrs, ...(cluster === undefined ? {} : { cluster }), members, collapsed: true } };
    });
    return { graph: { ...merged, nodes }, info: `${nodes.length} of ${graph.nodes.length} nodes` };
  },
};

const strongestLinks: BlockDefinition = {
  type: 'strongest-links',
  label: 'Strongest links',
  group: 'filter',
  description:
    'Keeps, for each node, its N strongest links (the most used) in and out, and drops the others. A dense graph becomes ' +
    'readable; the folders and files stay as they are.',
  defaults: { perNode: 10 },
  fields: [{ key: 'perNode', label: 'Links kept per node', kind: 'number', min: 1, max: 200, step: 1 }],
  apply: (graph, params): BlockOutput => {
    const perNode = Math.max(1, numberParam(params, 'perNode', 10));
    const usage = graph.edges.filter((edge) => edge.kind !== 'contains');
    const strongest = new Set<(typeof usage)[number]>();
    for (const side of ['source', 'target'] as const) {
      const byNode = new Map<string, typeof usage>();
      for (const edge of usage) {
        const list = byNode.get(edge[side]);
        if (list) list.push(edge);
        else byNode.set(edge[side], [edge]);
      }
      for (const edges of byNode.values()) {
        if (edges.length <= perNode) edges.forEach((edge) => strongest.add(edge));
        else [...edges].sort((a, b) => (b.count ?? 1) - (a.count ?? 1)).slice(0, perNode).forEach((edge) => strongest.add(edge));
      }
    }
    const result = keepEdges(graph, (edge) => edge.kind === 'contains' || strongest.has(edge));
    return { graph: result, info: `${result.edges.length} of ${graph.edges.length} links` };
  },
};

const withinClusters: BlockDefinition = {
  type: 'within-clusters',
  label: 'Inside the chosen clusters',
  group: 'filter',
  description:
    'Keeps what is inside the listed folders, files or classes and drops the rest. Made by the clusters panel when you ' +
    'open clusters; the level of detail then applies to what is left.',
  defaults: { ids: [] },
  fields: [{ key: 'ids', label: 'Inside (one per line)', kind: 'patterns' }],
  apply: (graph, params): BlockOutput => {
    const inside = new Set(listParam(params, 'ids'));
    if (inside.size === 0) return { graph, info: 'everything' };
    const result = keepNodes(graph, (node) => inside.has(node.id) || ancestorIds(node.id).some((id) => inside.has(id)));
    return { graph: result, info: `${result.nodes.length} of ${graph.nodes.length} nodes` };
  },
};

export const DETAIL_BLOCKS: readonly BlockDefinition[] = [autoDetail, strongestLinks, withinClusters];

/** The preset closest to a budget, for showing which one is active. */
export const presetOf = (budget: number | null) => DETAIL_PRESETS.find((preset) => preset.budget === budget) ?? null;

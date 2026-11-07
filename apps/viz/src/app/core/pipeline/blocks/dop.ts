import type { AttrValue, CodeEdge, CodeGraph, CodeNode, NodeKind } from '../../graph/code-graph';
import { type BlockDefinition, type BlockOutput, numberParam } from '../block';
import { groupNames, simpleName } from './dop-naming';
import { currentPartition, homeOf, proposedPartition } from './dop-partition';
import { evaluate, groupCohesion, type Metrics, similarityGraph, usageOf, type Usage } from './dop-usage';

/**
 * Data-oriented regrouping: data used by the same transformations is gathered into new types.
 * Port of `apps/code-transform` (same algorithm, same naming), run on the graph in the browser.
 */

const MODULE = 'proposed';

export interface DopOptions {
  writeWeight: number;
  exactOnly: boolean;
  resolution: number;
  minSimilarity: number;
}

function build(
  source: CodeGraph,
  usage: Usage,
  partition: readonly number[],
  names: ReadonlyMap<number, string>,
  homes: readonly (number | null)[],
): CodeGraph {
  const originals = new Map(source.nodes.map((node) => [node.id, node] as const));
  const nodes: CodeNode[] = [{ id: MODULE, kind: 'module', name: MODULE, parent: null }];
  const edges = new Map<string, CodeEdge>();
  const usedIds = new Set<string>();
  const newId = new Map<string, string>();

  const contain = (parent: string, child: string) =>
    edges.set(`${parent}>${child}:contains`, { source: parent, target: child, kind: 'contains' });

  for (const [group, name] of names) {
    const id = `${MODULE}::${name}`;
    const attrs: Record<string, AttrValue> = {
      proposed: true,
      cohesion: Math.round(groupCohesion(usage, partition, group) * 100),
    };
    nodes.push({ id, kind: 'class', name, parent: MODULE, attrs });
    contain(MODULE, id);
    usedIds.add(id);
  }

  const place = (original: string, kind: NodeKind, parent: string): void => {
    const node = originals.get(original);
    if (!node) return;
    let id = `${parent}/${node.name ?? simpleName(node.id)}`;
    for (let suffix = 2; usedIds.has(id); suffix++) id = `${parent}/${node.name ?? simpleName(node.id)}${suffix}`;
    usedIds.add(id);
    nodes.push({ ...node, id, kind, parent, origin: 'internal', attrs: { ...node.attrs, from: original } });
    contain(parent, id);
    newId.set(original, id);
  };

  partition.forEach((group, data) => {
    const type = `${MODULE}::${names.get(group)}`;
    place(usage.data[data], originals.get(usage.data[data])?.kind ?? 'field', type);
  });

  const called = new Set(source.edges.filter((edge) => edge.kind === 'calls').flatMap((edge) => [edge.source, edge.target]));
  homes.forEach((home, transformation) => {
    const original = usage.transformations[transformation];
    if (home !== null) place(original, 'method', `${MODULE}::${names.get(home)}`);
    else if (called.has(original)) place(original, 'function', MODULE);
  });

  for (const edge of source.edges) {
    if (edge.kind !== 'reads' && edge.kind !== 'writes' && edge.kind !== 'calls') continue;
    const from = newId.get(edge.source);
    const to = newId.get(edge.target);
    if (from === undefined || to === undefined || from === to) continue;
    const key = `${from}>${to}:${edge.kind}`;
    const existing = edges.get(key);
    if (existing) {
      existing.count = (existing.count ?? 1) + (edge.count ?? 1);
      if (edge.confidence !== 'heuristic') delete existing.confidence;
    } else {
      edges.set(key, { source: from, target: to, kind: edge.kind, count: edge.count, confidence: edge.confidence });
    }
  }

  const views = source.views ? [...source.views].sort((a, b) => Number(a.name !== 'data-flow') - Number(b.name !== 'data-flow')) : undefined;
  return { ...source, nodes, edges: [...edges.values()], views };
}

export interface DopResult {
  graph: CodeGraph;
  before: Metrics;
  after: Metrics;
}

export function regroup(graph: CodeGraph, options: DopOptions): DopResult {
  const usage = usageOf(graph, options.writeWeight, options.exactOnly);
  const similarity = similarityGraph(usage, options.minSimilarity);
  const before = currentPartition(usage);
  const after = proposedPartition(usage, similarity.communities(options.resolution));
  const names = groupNames(usage, before, after);
  const homes = usage.transformations.map((_, transformation) => homeOf(usage, after, transformation));
  return {
    graph: build(graph, usage, after, names, homes),
    before: evaluate(usage, similarity, before, options.resolution),
    after: evaluate(usage, similarity, after, options.resolution),
  };
}

const dopBlock: BlockDefinition = {
  type: 'dop-regroup',
  label: 'Regroup data (data-oriented)',
  group: 'transform',
  description:
    'Proposes new types gathering the data used by the same functions, and gives each function to the type ' +
    'it uses most. Works on reads/writes links: keep the "Edge kinds" filter before it. Same algorithm as code-transform.',
  defaults: { resolution: 1, minSimilarity: 0.2, writeWeight: 2, exactOnly: true },
  fields: [
    { key: 'resolution', label: 'Resolution (higher: more groups)', kind: 'number', min: 0.2, max: 5, step: 0.1 },
    { key: 'minSimilarity', label: 'Minimum similarity', kind: 'number', min: 0, max: 1, step: 0.05 },
    { key: 'writeWeight', label: 'Write weight (reads = 1)', kind: 'number', min: 1, max: 10, step: 0.5 },
    { key: 'exactOnly', label: 'Exact links only', kind: 'boolean' },
  ],
  apply: (graph, params): BlockOutput => {
    const result = regroup(graph, {
      resolution: numberParam(params, 'resolution', 1),
      minSimilarity: numberParam(params, 'minSimilarity', 0.2),
      writeWeight: numberParam(params, 'writeWeight', 2),
      exactOnly: params['exactOnly'] !== false,
    });
    const { before, after } = result;
    return {
      graph: result.graph,
      info:
        `${after.groups} groups · cohesion ${before.cohesion.toFixed(2)} → ${after.cohesion.toFixed(2)} · ` +
        `coupling ${before.coupling} → ${after.coupling}`,
    };
  },
};

export const TRANSFORM_BLOCKS: readonly BlockDefinition[] = [dopBlock];

export { usageOf, similarityGraph, groupCohesion, evaluate } from './dop-usage';
export type { Metrics } from './dop-usage';
export { simpleName, tokens } from './dop-naming';

import type { AttrValue, CodeEdge, CodeGraph, CodeNode, NodeKind } from '../../graph/code-graph';
import { type BlockDefinition, type BlockOutput, numberParam } from '../block';
import { WeightedGraph, communityCount, renumber } from '../louvain';

/**
 * Data-oriented regrouping: data used by the same transformations is gathered into new types.
 * Port of `apps/code-transform` (same algorithm, same naming), run on the graph in the browser.
 */

const MODULE = 'proposed';
const DATA: ReadonlySet<NodeKind> = new Set(['field', 'variable', 'constant']);
const TRANSFORMATION: ReadonlySet<NodeKind> = new Set(['function', 'method']);

interface Usage {
  data: string[];
  currentGroup: string[];
  transformations: string[];
  usedBy: [number, number][][];
  uses: [number, number][][];
}

export interface DopOptions {
  writeWeight: number;
  exactOnly: boolean;
  resolution: number;
  minSimilarity: number;
}

export interface Metrics {
  groups: number;
  modularity: number;
  cohesion: number;
  coupling: number;
}

export function usageOf(graph: CodeGraph, writeWeight: number, exactOnly: boolean): Usage {
  const usage: Usage = { data: [], currentGroup: [], transformations: [], usedBy: [], uses: [] };
  const dataIndex = new Map<string, number>();
  const transformationIndex = new Map<string, number>();

  for (const node of graph.nodes) {
    if (node.origin === 'external') continue;
    if (DATA.has(node.kind)) {
      dataIndex.set(node.id, usage.data.length);
      usage.data.push(node.id);
      usage.currentGroup.push(node.parent ?? '');
    } else if (TRANSFORMATION.has(node.kind)) {
      transformationIndex.set(node.id, usage.transformations.length);
      usage.transformations.push(node.id);
    }
  }

  const weights = new Map<string, number>();
  for (const edge of graph.edges) {
    if (edge.kind !== 'reads' && edge.kind !== 'writes') continue;
    if (exactOnly && edge.confidence === 'heuristic') continue;
    const transformation = transformationIndex.get(edge.source);
    const data = dataIndex.get(edge.target);
    if (transformation === undefined || data === undefined) continue;
    const key = `${data}:${transformation}`;
    weights.set(key, (weights.get(key) ?? 0) + (edge.kind === 'writes' ? writeWeight : 1) * (edge.count ?? 1));
  }

  usage.usedBy = usage.data.map(() => []);
  usage.uses = usage.transformations.map(() => []);
  const ordered = [...weights].map(([key, weight]) => [...key.split(':').map(Number), weight] as [number, number, number]);
  ordered.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [data, transformation, weight] of ordered) {
    usage.usedBy[data].push([transformation, weight]);
    usage.uses[transformation].push([data, weight]);
  }
  return usage;
}

const unusedData = (usage: Usage): number[] =>
  usage.usedBy.flatMap((row, data) => (row.length === 0 ? [data] : []));

/** Data linked by the cosine similarity of their usage vectors; weak links are dropped. */
export function similarityGraph(usage: Usage, minSimilarity: number): WeightedGraph {
  const norms = usage.usedBy.map((row) => Math.sqrt(row.reduce((sum, [, weight]) => sum + weight * weight, 0)));
  const dots = new Map<string, number>();
  for (const row of usage.uses) {
    for (let i = 0; i < row.length; i++) {
      for (let j = i + 1; j < row.length; j++) {
        const key = `${row[i][0]}:${row[j][0]}`;
        dots.set(key, (dots.get(key) ?? 0) + row[i][1] * row[j][1]);
      }
    }
  }
  const graph = new WeightedGraph(usage.data.length);
  const ordered = [...dots].map(([key, dot]) => [...key.split(':').map(Number), dot] as [number, number, number]);
  ordered.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [a, b, dot] of ordered) {
    const similarity = dot / (norms[a] * norms[b]);
    if (similarity >= minSimilarity) graph.addEdge(a, b, similarity);
  }
  return graph;
}

function cohesionTerms(usage: Usage, partition: readonly number[], group: number): [number, number] {
  const size = partition.filter((g) => g === group).length;
  const touching = new Map<number, number>();
  usage.usedBy.forEach((row, data) => {
    if (partition[data] !== group) return;
    for (const [transformation] of row) touching.set(transformation, (touching.get(transformation) ?? 0) + 1);
  });
  const touched = [...touching.values()].reduce((sum, count) => sum + count, 0);
  return [touched, size * touching.size];
}

export function groupCohesion(usage: Usage, partition: readonly number[], group: number): number {
  const [touched, possible] = cohesionTerms(usage, partition, group);
  return possible > 0 ? touched / possible : 0;
}

export function evaluate(usage: Usage, similarity: WeightedGraph, partition: readonly number[], resolution: number): Metrics {
  const groups = new Set(partition);
  let touched = 0;
  let possible = 0;
  for (const group of groups) {
    const [groupTouched, groupPossible] = cohesionTerms(usage, partition, group);
    touched += groupTouched;
    possible += groupPossible;
  }
  const coupling = usage.uses.reduce(
    (sum, row) => sum + Math.max(0, new Set(row.map(([data]) => partition[data])).size - 1),
    0,
  );
  return {
    groups: groups.size,
    modularity: similarity.modularity(partition, resolution),
    cohesion: possible > 0 ? touched / possible : 0,
    coupling,
  };
}

function currentPartition(usage: Usage): number[] {
  const indices = new Map<string, number>();
  return usage.currentGroup.map((group) => {
    let index = indices.get(group);
    if (index === undefined) {
      index = indices.size;
      indices.set(group, index);
    }
    return index;
  });
}

/** Louvain communities, with every unused data node moved to one dedicated group. */
function proposedPartition(usage: Usage, communities: readonly number[]): number[] {
  const unused = new Set(unusedData(usage));
  const deadGroup = communityCount(communities);
  return renumber(communities.map((community, data) => (unused.has(data) ? deadGroup : community)));
}

function homeOf(usage: Usage, partition: readonly number[], transformation: number): number | null {
  const weights = new Map<number, number>();
  for (const [data, weight] of usage.uses[transformation]) {
    weights.set(partition[data], (weights.get(partition[data]) ?? 0) + weight);
  }
  let best: [number, number] | null = null;
  for (const [group, weight] of [...weights].sort((a, b) => a[0] - b[0])) {
    if (best === null || weight > best[1]) best = [group, weight];
  }
  return best ? best[0] : null;
}

export const simpleName = (id: string): string => id.split(/[/:.]/).pop() ?? id;

/** Words of an identifier: snake_case, camelCase and PascalCase alike, lowercased. */
export function tokens(name: string): string[] {
  const words: string[] = [];
  let current = '';
  let previousLower = false;
  for (const character of name) {
    const alphanumeric = /\p{L}|\p{N}/u.test(character);
    if (!alphanumeric) {
      if (current) words.push(current);
      current = '';
      previousLower = false;
      continue;
    }
    const upper = character !== character.toLowerCase();
    if (upper && previousLower && current) {
      words.push(current);
      current = '';
    }
    previousLower = (character === character.toLowerCase() && character !== character.toUpperCase()) || /\p{N}/u.test(character);
    current += character.toLowerCase();
  }
  if (current) words.push(current);
  return words;
}

const pascal = (words: readonly string[]): string =>
  words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('');

function baseName(usage: Usage, before: readonly number[], data: readonly number[], spread: Map<number, Set<number>>): string {
  const frequency = new Map<string, number>();
  for (const d of data) {
    for (const word of tokens(simpleName(usage.data[d]))) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  }
  const top = [...frequency]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || (a[0] < b[0] ? -1 : 1))
    .slice(0, 2)
    .map(([word]) => word);

  const origin = new Map<number, number>();
  for (const d of data) origin.set(before[d], (origin.get(before[d]) ?? 0) + 1);
  let dominant: [number, number] | null = null;
  for (const [old, count] of origin) {
    if (dominant === null || count > dominant[1] || (count === dominant[1] && old < dominant[0])) dominant = [old, count];
  }
  if (dominant === null || dominant[1] * 5 < data.length * 3) {
    return top.length > 0 ? `${pascal(top)}Data` : 'Group';
  }

  const [old, count] = dominant;
  const sample = data.find((d) => before[d] === old);
  const ownerName = sample === undefined ? '' : pascal(tokens(simpleName(usage.currentGroup[sample])));
  const owner = ownerName || 'Group';
  const whole = spread.get(old)?.size === 1 && count === data.length;
  return whole ? owner : `${owner}${pascal(top)}`;
}

function groupNames(usage: Usage, before: readonly number[], after: readonly number[]): Map<number, string> {
  const members = new Map<number, number[]>();
  after.forEach((group, data) => members.set(group, [...(members.get(group) ?? []), data]));
  const spread = new Map<number, Set<number>>();
  before.forEach((old, data) => spread.set(old, (spread.get(old) ?? new Set<number>()).add(after[data])));
  const unused = new Set(unusedData(usage));

  const taken = new Set<string>();
  const names = new Map<number, string>();
  for (const [group, data] of [...members].sort((a, b) => a[0] - b[0])) {
    const base = data.every((d) => unused.has(d)) ? 'Unused' : baseName(usage, before, data, spread);
    let name = base;
    for (let suffix = 2; taken.has(name); suffix++) name = `${base}${suffix}`;
    taken.add(name);
    names.set(group, name);
  }
  return names;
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

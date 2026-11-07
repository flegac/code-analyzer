/** Which data each transformation uses, and how well a grouping holds together. */

import { CodeGraph, NodeKind } from '../../graph/code-graph';
import { WeightedGraph } from '../louvain';

export const DATA: ReadonlySet<NodeKind> = new Set(['field', 'variable', 'constant']);

export const TRANSFORMATION: ReadonlySet<NodeKind> = new Set(['function', 'method']);

export interface Usage {
  data: string[];
  currentGroup: string[];
  transformations: string[];
  usedBy: [number, number][][];
  uses: [number, number][][];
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

export const unusedData = (usage: Usage): number[] =>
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

export function cohesionTerms(usage: Usage, partition: readonly number[], group: number): [number, number] {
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

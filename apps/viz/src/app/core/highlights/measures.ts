import type { CodeGraph, CodeNode, EdgeKind, NodeKind } from '../../graph/model/code-graph';
import type { MetricId } from './highlight';

/** What a metric says of a node: the figure, its sentence, and where it stands from 0.0 (correct) to 1.0 (a problem). */
export interface Measured {
  weight: number;
  text: string;
}

export type MeasuredNodes = ReadonlyMap<string, Measured>;

const USES: ReadonlySet<EdgeKind> = new Set(['imports', 'calls', 'reads', 'writes', 'extends', 'implements', 'type_of']);
const REACHES: ReadonlySet<EdgeKind> = new Set(['calls', 'reads', 'writes', 'extends', 'implements', 'type_of']);
const OPERATIONS: ReadonlySet<NodeKind> = new Set(['function', 'method']);
const TYPES: ReadonlySet<NodeKind> = new Set(['class', 'interface', 'enum']);

/** Lines from which code starts to be long to read (weight 0 up to the first, 1 from the second). */
const LINES: Readonly<Partial<Record<NodeKind, readonly [number, number]>>> = {
  function: [15, 80],
  method: [15, 80],
  class: [100, 500],
  interface: [100, 500],
  enum: [100, 500],
  module: [150, 800],
};
const DEPENDENCIES = [8, 25] as const;
const DEPENDENTS = [10, 40] as const;

const ramp = (value: number, [from, to]: readonly [number, number]): number => Math.min(1, Math.max(0, (value - from) / (to - from)));
const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;
const isCode = (node: CodeNode): boolean => node.origin !== 'external' && node.kind in LINES;

/** The distinct ends of the uses, keyed by the node at the other end. */
function distinctUses(graph: CodeGraph, own: 'source' | 'target'): Map<string, Set<string>> {
  const other = own === 'source' ? 'target' : 'source';
  const uses = new Map<string, Set<string>>();
  for (const edge of graph.edges) {
    if (!USES.has(edge.kind) || edge.source === edge.target) continue;
    const ends = uses.get(edge[own]) ?? new Set<string>();
    ends.add(edge[other]);
    uses.set(edge[own], ends);
  }
  return uses;
}

function countedUses(graph: CodeGraph, own: 'source' | 'target', range: readonly [number, number], one: string, many?: string): Map<string, Measured> {
  const uses = distinctUses(graph, own);
  const measured = new Map<string, Measured>();
  for (const node of graph.nodes.filter(isCode)) {
    const count = uses.get(node.id)?.size ?? 0;
    measured.set(node.id, { weight: ramp(count, range), text: plural(count, one, many) });
  }
  return measured;
}

function lines(graph: CodeGraph): Map<string, Measured> {
  const measured = new Map<string, Measured>();
  for (const node of graph.nodes) {
    const range = LINES[node.kind];
    const count = node.attrs?.['lines'];
    if (node.origin === 'external' || range === undefined || typeof count !== 'number') continue;
    measured.set(node.id, { weight: ramp(count, range), text: plural(count, 'line') });
  }
  return measured;
}

/** The nodes a test calls, reads or writes, directly or through what those use, and the types and files they belong to. */
function reachedByTests(graph: CodeGraph): Set<string> {
  const next = new Map<string, string[]>();
  for (const edge of graph.edges) if (REACHES.has(edge.kind)) next.set(edge.source, [...(next.get(edge.source) ?? []), edge.target]);
  const parents = new Map(graph.nodes.map((node) => [node.id, node.parent ?? null]));
  const reached = new Set(graph.nodes.filter((node) => node.attrs?.['test'] === true).map((node) => node.id));
  const pending = [...reached];
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    for (const target of next.get(id) ?? []) if (!reached.has(target)) (reached.add(target), pending.push(target));
  }
  for (const id of [...reached]) for (let parent = parents.get(id); parent; parent = parents.get(parent)) reached.add(parent);
  return reached;
}

function testReach(graph: CodeGraph): Map<string, Measured> {
  const reached = reachedByTests(graph);
  const measured = new Map<string, Measured>();
  for (const node of graph.nodes) {
    const target = node.origin !== 'external' && (OPERATIONS.has(node.kind) || TYPES.has(node.kind)) && node.attrs?.['test'] !== true;
    if (target) measured.set(node.id, reached.has(node.id) ? { weight: 0, text: 'reached by a test' } : { weight: 1, text: 'no test reaches it' });
  }
  return measured;
}

/** What closes over its members, folders and files, takes the worst of what it holds. */
function withContainers(graph: CodeGraph, own: Map<string, Measured>): Map<string, Measured> {
  const parents = new Map(graph.nodes.map((node) => [node.id, node.parent ?? null]));
  const all = new Map(own);
  for (const [id, measured] of own) {
    for (let parent = parents.get(id); parent; parent = parents.get(parent)) {
      const held = all.get(parent);
      if (held === undefined || (!own.has(parent) && measured.weight > held.weight)) all.set(parent, { weight: measured.weight, text: 'the worst of what it holds' });
    }
  }
  return all;
}

/** A metric measured on every node of the graph it applies to; the other nodes are not in the result. */
export function measureGraph(metric: MetricId, graph: CodeGraph): MeasuredNodes {
  const measured = {
    lines: () => lines(graph),
    dependencies: () => countedUses(graph, 'source', DEPENDENCIES, 'dependency', 'dependencies'),
    dependents: () => countedUses(graph, 'target', DEPENDENTS, 'dependent'),
    'test-reach': () => testReach(graph),
  }[metric]();
  return withContainers(graph, measured);
}

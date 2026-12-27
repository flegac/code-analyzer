import type { AdjacencyGraph } from '../../graph/model/graph.model';
import type { GraphNode } from '../../graph/model/graph-node';
import type { NodeMetrics } from './node-metrics';

const MAX_CYCLE_DEPTH = 10;

export class CycleCounter implements NodeMetrics {
  readonly name = 'cycles';
  private readonly counts = new Map<string, number>();
  private readonly seen = new Set<string>();

  constructor(graph: AdjacencyGraph) {
    for (const id of Object.keys(graph)) this.counts.set(id, 0);

    for (const component of stronglyConnectedComponents(graph)) {
      const members = new Set(component);
      const subgraph: AdjacencyGraph = Object.fromEntries(
        component.map((id) => [id, graph[id].filter((neighbor) => members.has(neighbor))]),
      );
      for (const start of component) this.walk(start, start, subgraph, [], new Set());
    }
  }

  valueOf(node: GraphNode): number {
    return this.counts.get(node.id) ?? 0;
  }

  private walk(current: string, start: string, graph: AdjacencyGraph, path: string[], visited: Set<string>): void {
    if (path.length > MAX_CYCLE_DEPTH) return;

    path.push(current);
    visited.add(current);
    for (const next of graph[current] ?? []) {
      if (next === start && path.length > 1) {
        this.register(path);
      } else if (!visited.has(next)) {
        this.walk(next, start, graph, path, visited);
      }
    }
    path.pop();
    visited.delete(current);
  }

  private register(path: string[]): void {
    const key = canonicalCycle(path);
    if (this.seen.has(key)) return;
    this.seen.add(key);
    for (const id of path) this.counts.set(id, (this.counts.get(id) ?? 0) + 1);
  }
}

function canonicalCycle(path: string[]): string {
  const smallest = path.reduce((best, id, index) => (id < path[best] ? index : best), 0);
  return [...path.slice(smallest), ...path.slice(0, smallest)].join(',');
}

/** Tarjan's algorithm, keeping only components that contain a cycle. */
function stronglyConnectedComponents(graph: AdjacencyGraph): string[][] {
  let counter = 0;
  const index = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const components: string[][] = [];

  const connect = (v: string): void => {
    index.set(v, counter);
    lowlink.set(v, counter);
    counter++;
    stack.push(v);
    onStack.add(v);

    for (const w of graph[v] ?? []) {
      if (!index.has(w)) {
        connect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, index.get(w)!));
      }
    }

    if (lowlink.get(v) === index.get(v)) {
      const component: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      if (component.length > 1) components.push(component);
    }
  };

  for (const v of Object.keys(graph)) if (!index.has(v)) connect(v);
  return components;
}

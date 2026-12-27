import type { CodeEdge, CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { type BlockDefinition, type BlockOutput } from '../block';

/**
 * The way data flows, as directed edges: a write sends data from the operation to the data, a read from the data to the
 * operation, and a call passes it from the caller to what is called. Anything else (contains, imports, types) carries none.
 */
function flowOf(edge: CodeEdge): { from: string; to: string } | null {
  if (edge.source === edge.target) return null;
  switch (edge.kind) {
    case 'writes':
    case 'calls':
      return { from: edge.source, to: edge.target };
    case 'reads':
      return { from: edge.target, to: edge.source };
    default:
      return null;
  }
}

/** The strongly connected components, by Tarjan's algorithm without recursion: loops of flow end up in one. */
function components(ids: readonly string[], next: ReadonlyMap<string, readonly string[]>): Map<string, number> {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const result = new Map<string, number>();
  let counter = 0;
  let count = 0;

  for (const root of ids) {
    if (index.has(root)) continue;
    const work: { id: string; position: number }[] = [{ id: root, position: 0 }];
    index.set(root, counter);
    low.set(root, counter++);
    stack.push(root);
    onStack.add(root);
    while (work.length > 0) {
      const frame = work[work.length - 1];
      const targets = next.get(frame.id) ?? [];
      if (frame.position < targets.length) {
        const target = targets[frame.position++];
        if (!index.has(target)) {
          index.set(target, counter);
          low.set(target, counter++);
          stack.push(target);
          onStack.add(target);
          work.push({ id: target, position: 0 });
        } else if (onStack.has(target)) {
          low.set(frame.id, Math.min(low.get(frame.id)!, index.get(target)!));
        }
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent.id, Math.min(low.get(parent.id)!, low.get(frame.id)!));
      if (low.get(frame.id) === index.get(frame.id)) {
        for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
          onStack.delete(member);
          result.set(member, count);
          if (member === frame.id) break;
        }
        count++;
      }
    }
  }
  return result;
}

export interface FlowSummary {
  nodes: number;
  stages: number;
  sources: number;
  sinks: number;
}

/**
 * Where each node stands in the flow of data. The flow is cut into stages: sources first (nothing flows into them), then
 * each node one stage after the last of those that flow into it; the nodes of a loop share a stage. `stage` goes from 0
 * (source) to 1 (the end of the longest chain) and `flowRole` says `source`, `sink`, `loop` or `step`. The reads of the
 * graph are turned round so that every link goes the way the data does, which is the way the gradients and the arrows then run.
 */
export function annotateFlow(graph: CodeGraph, reverseReads: boolean): { graph: CodeGraph; summary: FlowSummary } {
  const internal = new Set(graph.nodes.filter((node) => node.origin !== 'external').map((node) => node.id));
  const next = new Map<string, string[]>();
  const flowing = new Set<string>();
  for (const edge of graph.edges) {
    const flow = flowOf(edge);
    if (!flow || !internal.has(flow.from) || !internal.has(flow.to)) continue;
    (next.get(flow.from) ?? next.set(flow.from, []).get(flow.from)!).push(flow.to);
    flowing.add(flow.from);
    flowing.add(flow.to);
  }

  const ids = [...flowing];
  const component = components(ids, next);
  const size = new Map<number, number>();
  for (const id of ids) size.set(component.get(id)!, (size.get(component.get(id)!) ?? 0) + 1);

  // the components form a DAG: a stage is the longest chain of components that leads to it
  const after = new Map<number, Set<number>>();
  const incoming = new Map<number, number>();
  for (const id of ids) {
    const from = component.get(id)!;
    if (!incoming.has(from)) incoming.set(from, 0);
    for (const target of next.get(id) ?? []) {
      const to = component.get(target)!;
      if (from === to) continue;
      const set = after.get(from) ?? after.set(from, new Set()).get(from)!;
      if (!set.has(to)) {
        set.add(to);
        incoming.set(to, (incoming.get(to) ?? 0) + 1);
      }
    }
  }
  const stage = new Map<number, number>();
  const ready = [...incoming].filter(([, count]) => count === 0).map(([id]) => id);
  for (const id of ready) stage.set(id, 0);
  for (let head = 0; head < ready.length; head++) {
    const from = ready[head];
    for (const to of after.get(from) ?? []) {
      stage.set(to, Math.max(stage.get(to) ?? 0, stage.get(from)! + 1));
      incoming.set(to, incoming.get(to)! - 1);
      if (incoming.get(to) === 0) ready.push(to);
    }
  }
  const last = Math.max(0, ...stage.values());

  const hasInput = new Set<number>();
  for (const targets of after.values()) for (const target of targets) hasInput.add(target);
  const summary: FlowSummary = { nodes: ids.length, stages: last + 1, sources: 0, sinks: 0 };

  const nodes = graph.nodes.map((node): CodeNode => {
    const own = component.get(node.id);
    if (own === undefined) return node;
    const isSource = !hasInput.has(own);
    const isSink = (after.get(own)?.size ?? 0) === 0;
    if (isSource) summary.sources++;
    if (isSink) summary.sinks++;
    const role = (size.get(own) ?? 1) > 1 ? 'loop' : isSource && !isSink ? 'source' : isSink && !isSource ? 'sink' : 'step';
    return { ...node, attrs: { ...node.attrs, stage: last === 0 ? 0 : Number(((stage.get(own) ?? 0) / last).toFixed(3)), flowRole: role } };
  });
  const edges = reverseReads ? graph.edges.map((edge): CodeEdge => (edge.kind === 'reads' ? { ...edge, source: edge.target, target: edge.source, kind: 'read_by' } : edge)) : graph.edges;
  return { graph: { ...graph, nodes, edges }, summary };
}

const dataFlow: BlockDefinition = {
  type: 'data-flow',
  label: 'Data flow',
  group: 'transform',
  description:
    'Cuts the flow of data into stages: sources first, then each node after what flows into it (a write sends data to the data, a read ' +
    'brings it to the operation, a call passes it on). `stage` (0 to 1) and `flowRole` become node attributes: colour the nodes by them. ' +
    'The reads can be turned round (and named `read_by`) so that every link goes the way the data does.',
  defaults: { reverseReads: true },
  fields: [{ key: 'reverseReads', label: 'Links go the way the data does (reads turned round)', kind: 'boolean' }],
  apply: (graph, params): BlockOutput => {
    const { graph: annotated, summary } = annotateFlow(graph, params['reverseReads'] !== false);
    return { graph: annotated, info: `${summary.nodes} nodes in ${summary.stages} stages, ${summary.sources} sources, ${summary.sinks} sinks` };
  },
};

export const DATA_FLOW_BLOCKS: readonly BlockDefinition[] = [dataFlow];

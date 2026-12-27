import type { CodeGraph, CodeNode, NodeKind } from '../../../graph/model/code-graph';
import { type BlockDefinition, type BlockOutput, numberParam } from '../block';
import { keepNodes } from '../graph-ops';

export interface UsageOptions {
  /** Distinct users from which a node counts as a hub. */
  hubFanIn: number;
  /** Direct members from which a class or a module counts as too big. */
  godMembers: number;
  /** Flag what nothing uses. */
  unused: boolean;
}

export interface UsageSummary {
  hubs: number;
  cycles: number;
  tooBig: number;
  unused: number;
}

const NEVER_FLAGGED_AS_UNUSED = new Set(['main', 'constructor', 'new', 'default', 'fmt', 'from', 'drop', 'clone', 'eq', 'hash', 'deref']);
const UNUSED_KINDS: ReadonlySet<NodeKind> = new Set(['function', 'method', 'class', 'interface', 'enum', 'constant', 'variable', 'field']);
const CONTAINER_KINDS: ReadonlySet<NodeKind> = new Set(['module', 'class', 'interface', 'enum']);

const isInternal = (node: CodeNode) => node.origin !== 'external';
const isDunder = (name: string) => name.startsWith('__') && name.endsWith('__');

/**
 * Counts how each node is used and flags the ones worth a look: `fanIn`, `fanOut` (distinct users and
 * used nodes), `uses` (occurrences in the code), `members`, and
 * - `hub` when many nodes use it,
 * - `problem`: `cycle` (it is part of a loop of uses), `too-big` (a class or a module with many members),
 *   `unused` (nothing uses it; it may well be an entry point or a public API).
 * Only the relations still in the graph count, so choose them first.
 */
export function annotateUsage(graph: CodeGraph, options: UsageOptions): { graph: CodeGraph; summary: UsageSummary } {
  const usage = graph.edges.filter((edge) => edge.kind !== 'contains' && edge.source !== edge.target);
  const users = new Map<string, Set<string>>();
  const used = new Map<string, Set<string>>();
  const occurrences = new Map<string, number>();
  for (const edge of usage) {
    add(users, edge.target, edge.source);
    add(used, edge.source, edge.target);
    occurrences.set(edge.target, (occurrences.get(edge.target) ?? 0) + (edge.count ?? 1));
  }

  const members = new Map<string, number>();
  for (const node of graph.nodes) if (node.parent) members.set(node.parent, (members.get(node.parent) ?? 0) + 1);

  const inCycle = nodesInCycles(graph.nodes, usage.map((edge) => [edge.source, edge.target] as const));
  const summary: UsageSummary = { hubs: 0, cycles: 0, tooBig: 0, unused: 0 };

  const nodes = graph.nodes.map((node): CodeNode => {
    const fanIn = users.get(node.id)?.size ?? 0;
    const attrs: Record<string, string | number | boolean> = {
      ...node.attrs,
      fanIn,
      fanOut: used.get(node.id)?.size ?? 0,
      uses: occurrences.get(node.id) ?? 0,
    };
    delete attrs['problem'];
    delete attrs['hub'];

    if (isInternal(node)) {
      if (node.kind !== 'package' && fanIn >= options.hubFanIn) {
        attrs['hub'] = 'hub';
        summary.hubs++;
      }
      const count = members.get(node.id) ?? 0;
      if (inCycle.has(node.id)) {
        attrs['problem'] = 'cycle';
        summary.cycles++;
      } else if (CONTAINER_KINDS.has(node.kind) && count >= options.godMembers) {
        attrs['problem'] = 'too-big';
        summary.tooBig++;
      } else if (options.unused && isUnused(node, fanIn)) {
        attrs['problem'] = 'unused';
        summary.unused++;
      }
    }
    return { ...node, attrs };
  });
  return { graph: { ...graph, nodes }, summary };
}

function isUnused(node: CodeNode, fanIn: number): boolean {
  const name = node.name ?? node.id;
  return fanIn === 0 && UNUSED_KINDS.has(node.kind) && !NEVER_FLAGGED_AS_UNUSED.has(name) && !isDunder(name);
}

function add(map: Map<string, Set<string>>, key: string, value: string): void {
  const set = map.get(key);
  if (set) set.add(value);
  else map.set(key, new Set([value]));
}

/** Nodes that belong to a loop of uses (a strongly connected group of more than one node), by Tarjan's algorithm. */
function nodesInCycles(nodes: readonly CodeNode[], edges: readonly (readonly [string, string])[]): Set<string> {
  const next = new Map<string, string[]>();
  for (const [source, target] of edges) {
    const list = next.get(source);
    if (list) list.push(target);
    else next.set(source, [target]);
  }

  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const found = new Set<string>();
  let counter = 0;

  for (const { id: root } of nodes) {
    if (index.has(root)) continue;
    // iterative depth-first search: deep call chains must not overflow the call stack
    const work: { id: string; child: number }[] = [{ id: root, child: 0 }];
    while (work.length > 0) {
      const frame = work[work.length - 1];
      if (frame.child === 0 && !index.has(frame.id)) {
        index.set(frame.id, counter);
        low.set(frame.id, counter);
        counter++;
        stack.push(frame.id);
        onStack.add(frame.id);
      }
      const children = next.get(frame.id) ?? [];
      if (frame.child < children.length) {
        const child = children[frame.child++];
        if (!index.has(child)) work.push({ id: child, child: 0 });
        else if (onStack.has(child)) low.set(frame.id, Math.min(low.get(frame.id) ?? 0, index.get(child) ?? 0));
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent.id, Math.min(low.get(parent.id) ?? 0, low.get(frame.id) ?? 0));
      if (low.get(frame.id) === index.get(frame.id)) {
        const group: string[] = [];
        let member: string | undefined;
        do {
          member = stack.pop();
          if (member === undefined) break;
          onStack.delete(member);
          group.push(member);
        } while (member !== frame.id);
        if (group.length > 1) for (const id of group) found.add(id);
      }
    }
  }
  return found;
}

const usageMetrics: BlockDefinition = {
  type: 'usage-metrics',
  label: 'Usage, hubs and problems',
  group: 'transform',
  description:
    'Counts who uses what (fanIn, fanOut, uses), marks hubs (used by many) and problems (loops of uses, too big, unused). The values become node attributes: size or colour the nodes by them.',
  defaults: { hubFanIn: 8, godMembers: 25, unused: true },
  fields: [
    { key: 'hubFanIn', label: 'Hub from N users', kind: 'number', min: 2, max: 200, step: 1 },
    { key: 'godMembers', label: 'Too big from N members', kind: 'number', min: 5, max: 500, step: 1 },
    { key: 'unused', label: 'Flag what nothing uses', kind: 'boolean' },
  ],
  apply: (graph, params): BlockOutput => {
    const { graph: annotated, summary } = annotateUsage(graph, {
      hubFanIn: numberParam(params, 'hubFanIn', 8),
      godMembers: numberParam(params, 'godMembers', 25),
      unused: params['unused'] !== false,
    });
    return {
      graph: annotated,
      info: `${summary.hubs} hubs · ${summary.cycles} in loops · ${summary.tooBig} too big · ${summary.unused} unused`,
    };
  },
};

const withAttribute: BlockDefinition = {
  type: 'with-attribute',
  label: 'Only nodes with an attribute',
  group: 'filter',
  description: 'Keeps the nodes that have the attribute (e.g. problem, hub), or a given value of it.',
  defaults: { attribute: 'problem', value: '' },
  fields: [
    { key: 'attribute', label: 'Attribute', kind: 'text', placeholder: 'problem' },
    { key: 'value', label: 'Value (any if empty)', kind: 'text', placeholder: 'cycle' },
  ],
  apply: (graph, params) => {
    const attribute = String(params['attribute'] ?? '').trim();
    const value = String(params['value'] ?? '').trim();
    if (!attribute) return graph;
    return keepNodes(graph, (node) => {
      const found = node.attrs?.[attribute];
      return found !== undefined && (value === '' || String(found) === value);
    });
  },
};

export const USAGE_BLOCKS: readonly BlockDefinition[] = [usageMetrics, withAttribute];

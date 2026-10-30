import { type AdjacencyGraph, linkKey } from './graph.model';

export const SCHEMA = 'code-graph/2';
export const LEGACY_GENERATOR = 'legacy-adapter';

export const NODE_KINDS = ['module', 'type', 'field', 'variable', 'function', 'method', 'symbol'] as const;
export const EDGE_KINDS = ['contains', 'imports', 'calls', 'reads', 'writes', 'extends', 'implements', 'type_of'] as const;

export type NodeKind = (typeof NODE_KINDS)[number];
export type EdgeKind = (typeof EDGE_KINDS)[number];
export type Role = 'container' | 'data' | 'transformation' | 'unknown';
export type AttrValue = string | number | boolean;

export interface CodeNode {
  id: string;
  kind: NodeKind;
  name?: string;
  parent?: string | null;
  origin?: 'internal' | 'external';
  loc?: { file: string; line: number; endLine?: number };
  attrs?: Record<string, AttrValue>;
}

export interface CodeEdge {
  source: string;
  target: string;
  kind: EdgeKind;
  count?: number;
  confidence?: 'exact' | 'heuristic';
}

export interface CodeView {
  name: string;
  nodeKinds?: NodeKind[];
  edgeKinds?: EdgeKind[];
}

export interface CodeGraphMeta {
  name: string;
  languages?: string[];
  root?: string;
  generator?: { name: string; version?: string };
  generatedAt?: string;
  revision?: string;
}

export interface CodeGraph {
  schema: typeof SCHEMA;
  meta: CodeGraphMeta;
  nodes: CodeNode[];
  edges: CodeEdge[];
  views?: CodeView[];
}

export const ROLE_OF: Record<NodeKind, Role> = {
  module: 'container',
  type: 'container',
  field: 'data',
  variable: 'data',
  function: 'transformation',
  method: 'transformation',
  symbol: 'unknown',
};

/** Display category, shared with the legacy `category.text` values the viewer already understands. */
const CATEGORY_OF: Record<NodeKind, string> = {
  module: 'Module',
  type: 'Class',
  field: 'Field',
  variable: 'Variable',
  function: 'Function',
  method: 'Method',
  symbol: 'Other',
};

/** When several edge kinds join the same pair, the first one listed is displayed. */
const KIND_PRIORITY: readonly EdgeKind[] = ['writes', 'reads', 'calls', 'extends', 'implements', 'type_of', 'imports', 'contains'];

const isNodeKind = (value: unknown): value is NodeKind => NODE_KINDS.includes(value as NodeKind);
const isEdgeKind = (value: unknown): value is EdgeKind => EDGE_KINDS.includes(value as EdgeKind);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Checks the shape of a parsed `graph.json`; throws a readable error on the first problem. */
export function parseCodeGraph(value: unknown): CodeGraph {
  if (!isRecord(value) || value['schema'] !== SCHEMA) {
    throw new Error(`Not a ${SCHEMA} document`);
  }
  const { meta, nodes, edges, views } = value;
  if (!isRecord(meta) || typeof meta['name'] !== 'string') throw new Error('graph.meta.name is required');
  if (!Array.isArray(nodes)) throw new Error('graph.nodes must be an array');
  if (!Array.isArray(edges)) throw new Error('graph.edges must be an array');

  const ids = new Set<string>();
  nodes.forEach((node, index) => {
    if (!isRecord(node) || typeof node['id'] !== 'string') throw new Error(`nodes[${index}]: id is required`);
    if (!isNodeKind(node['kind'])) throw new Error(`nodes[${index}] (${node['id']}): unknown kind "${String(node['kind'])}"`);
    ids.add(node['id']);
  });
  edges.forEach((edge, index) => {
    if (!isRecord(edge) || typeof edge['source'] !== 'string' || typeof edge['target'] !== 'string') {
      throw new Error(`edges[${index}]: source and target are required`);
    }
    if (!isEdgeKind(edge['kind'])) throw new Error(`edges[${index}]: unknown kind "${String(edge['kind'])}"`);
    if (!ids.has(edge['source']) || !ids.has(edge['target'])) {
      throw new Error(`edges[${index}]: ${edge['source']} -> ${edge['target']} references an unknown node`);
    }
  });
  return { schema: SCHEMA, meta: meta as unknown as CodeGraphMeta, nodes: nodes as CodeNode[], edges: edges as CodeEdge[], views: views as CodeView[] | undefined };
}

export interface LegacyProject {
  name: string;
  relation: AdjacencyGraph;
  /** Optional `classes.json`: class -> methods. */
  classes?: AdjacencyGraph | null;
  /** `<label>.<number|text>` -> (node id -> value), as read from `nodes/`. */
  features?: Record<string, Record<string, unknown>>;
}

const LEGACY_CATEGORY: Record<string, NodeKind> = {
  Module: 'module',
  Class: 'type',
  Method: 'method',
  Function: 'function',
  Constant: 'variable',
};

/** Guesses the kind of a v1 node id (`a.b`, `a.b::Name`, `a.b::Class/method`). */
function legacyKind(id: string, category: unknown): NodeKind {
  if (typeof category === 'string') return LEGACY_CATEGORY[category] ?? 'symbol';
  if (id.includes('/')) return 'method';
  if (!id.includes('::')) return 'module';
  const name = id.slice(id.lastIndexOf('::') + 2);
  return /^[A-Z]/.test(name) ? 'type' : 'function';
}

function legacyParent(id: string, known: ReadonlySet<string>): string | null {
  const slash = id.lastIndexOf('/');
  if (slash >= 0) return id.slice(0, slash);
  const separator = id.lastIndexOf('::');
  if (separator >= 0) return id.slice(0, separator);
  for (let dot = id.lastIndexOf('.'); dot > 0; dot = id.lastIndexOf('.', dot - 1)) {
    const ancestor = id.slice(0, dot);
    if (known.has(ancestor)) return ancestor;
  }
  return null;
}

/** Converts a v1 project (adjacency lists + node data files) into an in-memory v2 graph. */
export function fromLegacy({ name, relation, classes, features = {} }: LegacyProject): CodeGraph {
  const ids = new Set<string>();
  for (const [source, targets] of Object.entries({ ...classes, ...relation })) {
    ids.add(source);
    targets.forEach((target) => ids.add(target));
  }

  const category = features['category.text'] ?? {};
  const nodes: CodeNode[] = [...ids].map((id) => {
    const kind = legacyKind(id, category[id]);
    const node: CodeNode = { id, kind, name: id.split(/::|\/|\./).pop() ?? id, parent: legacyParent(id, ids) };
    const attrs: Record<string, AttrValue> = {};
    if (category[id] === 'Constant') attrs['constant'] = true;
    for (const [key, values] of Object.entries(features)) {
      const [label] = key.split('.');
      const value = values[id];
      if (label === 'category' || (typeof value !== 'number' && typeof value !== 'string')) continue;
      attrs[label] = value;
    }
    if (Object.keys(attrs).length > 0) node.attrs = attrs;
    return node;
  });

  const edges: CodeEdge[] = [];
  for (const [source, targets] of Object.entries(classes ?? {})) {
    targets.forEach((target) => edges.push({ source, target, kind: 'contains' }));
  }
  for (const [source, targets] of Object.entries(relation)) {
    targets.forEach((target) => edges.push({ source, target, kind: 'imports' }));
  }

  return { schema: SCHEMA, meta: { name, generator: { name: LEGACY_GENERATOR } }, nodes, edges };
}

export interface Selection {
  nodeKinds: ReadonlySet<NodeKind>;
  edgeKinds: ReadonlySet<EdgeKind>;
  /** Keep edges whose target was resolved by name only. */
  heuristic: boolean;
}

export interface SelectedEdges {
  adjacency: AdjacencyGraph;
  /** `linkKey(source, target)` -> displayed edge kind. */
  kinds: Map<string, EdgeKind>;
}

const betterKind = (current: EdgeKind | undefined, candidate: EdgeKind): EdgeKind =>
  current === undefined || KIND_PRIORITY.indexOf(candidate) < KIND_PRIORITY.indexOf(current) ? candidate : current;

export function isLegacy(graph: CodeGraph): boolean {
  return graph.meta.generator?.name === LEGACY_GENERATOR;
}

/** Number of edges of each kind, and of nodes of each kind. */
export function kindCounts(graph: CodeGraph): { nodes: Map<NodeKind, number>; edges: Map<EdgeKind, number> } {
  const nodes = new Map<NodeKind, number>();
  const edges = new Map<EdgeKind, number>();
  for (const node of graph.nodes) nodes.set(node.kind, (nodes.get(node.kind) ?? 0) + 1);
  for (const edge of graph.edges) edges.set(edge.kind, (edges.get(edge.kind) ?? 0) + 1);
  return { nodes, edges };
}

/** First declared view when there is one (a sensible default), else every kind except `contains`. */
export function defaultSelection(graph: CodeGraph, view: CodeView | undefined = graph.views?.[0]): Selection {
  const { nodes, edges } = kindCounts(graph);
  const present = <T extends string>(counts: Map<T, number>, wanted: readonly T[] | undefined) =>
    new Set((wanted ?? [...counts.keys()]).filter((kind) => counts.has(kind)));
  const edgeKinds = present(edges, view?.edgeKinds);
  edgeKinds.delete('contains');
  return { nodeKinds: present(nodes, view?.nodeKinds), edgeKinds, heuristic: true };
}

/**
 * The relation to display: edges of the enabled kinds between nodes of the enabled kinds.
 * `contains` is never part of it, the hierarchy is drawn from the ids.
 * Isolated nodes are kept only for legacy graphs, where `relation.json` lists them.
 */
export function selectEdges(graph: CodeGraph, selection: Selection): SelectedEdges {
  const kindOf = new Map(graph.nodes.map((node) => [node.id, node.kind] as const));
  const visible = (id: string) => {
    const kind = kindOf.get(id);
    return kind !== undefined && selection.nodeKinds.has(kind);
  };

  const sets = new Map<string, Set<string>>();
  const touch = (id: string) => {
    let targets = sets.get(id);
    if (!targets) sets.set(id, (targets = new Set()));
    return targets;
  };
  if (isLegacy(graph)) for (const node of graph.nodes) if (visible(node.id)) touch(node.id);

  const kinds = new Map<string, EdgeKind>();
  for (const edge of graph.edges) {
    if (edge.kind === 'contains' || !selection.edgeKinds.has(edge.kind)) continue;
    if (!selection.heuristic && edge.confidence === 'heuristic') continue;
    if (!visible(edge.source) || !visible(edge.target) || edge.source === edge.target) continue;

    touch(edge.source).add(edge.target);
    touch(edge.target);
    const key = linkKey(edge.source, edge.target);
    kinds.set(key, betterKind(kinds.get(key), edge.kind));
  }

  const adjacency: AdjacencyGraph = {};
  for (const [id, targets] of sets) adjacency[id] = [...targets];
  return { adjacency, kinds };
}

/** Re-keys edge kinds after nodes were merged by `mapping`, dropping self links. */
export function remapKinds(kinds: ReadonlyMap<string, EdgeKind>, mapping: (id: string) => string): Map<string, EdgeKind> {
  const remapped = new Map<string, EdgeKind>();
  for (const [key, kind] of kinds) {
    const [source, target] = key.split('\u0000');
    const [mappedSource, mappedTarget] = [mapping(source), mapping(target)];
    if (mappedSource === mappedTarget) continue;
    const mappedKey = linkKey(mappedSource, mappedTarget);
    remapped.set(mappedKey, betterKind(remapped.get(mappedKey), kind));
  }
  return remapped;
}

/** Per-node values in the `<label>.<number|text>` shape the viewer panels consume. */
export function featuresOf(graph: CodeGraph): Record<string, Record<string, unknown>> {
  const features: Record<string, Record<string, unknown>> = {};
  const put = (key: string, id: string, value: unknown) => {
    (features[key] ??= {})[id] = value;
  };

  for (const node of graph.nodes) {
    put('category.text', node.id, node.attrs?.['constant'] === true ? 'Constant' : CATEGORY_OF[node.kind]);
    put('kind.text', node.id, node.kind);
    put('role.text', node.id, ROLE_OF[node.kind]);
    if (node.origin) put('origin.text', node.id, node.origin);
    if (node.loc) put('file.text', node.id, node.loc.file);
    for (const [key, value] of Object.entries(node.attrs ?? {})) {
      if (typeof value === 'number') put(`${key}.number`, node.id, value);
      else if (typeof value === 'string') put(`${key}.text`, node.id, value);
    }
  }
  return features;
}

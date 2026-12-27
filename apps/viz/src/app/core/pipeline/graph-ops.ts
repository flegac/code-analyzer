import type { CodeEdge, CodeGraph, CodeNode } from '../../graph/model/code-graph';

const SEPARATOR = '\u0000';

/** Nodes accepted by `keep`, with the edges between them; parents point to the nearest kept ancestor. */
export function keepNodes(graph: CodeGraph, keep: (node: CodeNode) => boolean): CodeGraph {
  const kept = new Set(graph.nodes.filter(keep).map((node) => node.id));
  const parentOf = new Map(graph.nodes.map((node) => [node.id, node.parent ?? null] as const));

  const keptAncestor = (id: string | null): string | null => {
    for (let hops = 0; id !== null && hops < 64; hops++) {
      if (kept.has(id)) return id;
      id = parentOf.get(id) ?? null;
    }
    return null;
  };

  const nodes = graph.nodes
    .filter((node) => kept.has(node.id))
    .map((node) => (node.parent && !kept.has(node.parent) ? { ...node, parent: keptAncestor(node.parent) } : node));
  const edges = graph.edges.filter((edge) => kept.has(edge.source) && kept.has(edge.target));
  return { ...graph, nodes, edges };
}

export function keepEdges(graph: CodeGraph, keep: (edge: CodeEdge) => boolean): CodeGraph {
  return { ...graph, edges: graph.edges.filter(keep) };
}

/**
 * Merges nodes: `target` gives the id each node ends up in. An existing node with that id absorbs
 * the others, else `create` builds it. Edges are redirected, counts summed, self links dropped.
 */
export function mergeNodes(
  graph: CodeGraph,
  target: (node: CodeNode) => string,
  create: (id: string, members: CodeNode[]) => CodeNode,
): CodeGraph {
  const mapped = new Map(graph.nodes.map((node) => [node.id, target(node)] as const));
  const groups = new Map<string, CodeNode[]>();
  for (const node of graph.nodes) {
    const id = mapped.get(node.id) ?? node.id;
    const members = groups.get(id);
    if (members) members.push(node);
    else groups.set(id, [node]);
  }

  const nodes: CodeNode[] = [];
  for (const [id, members] of groups) {
    const kept = members.find((member) => member.id === id);
    const untouched = members.length === 1 && kept !== undefined;
    const node = kept ?? create(id, members);
    const parent = node.parent ? (mapped.get(node.parent) ?? node.parent) : null;
    nodes.push(untouched && parent === (node.parent ?? null) ? node : { ...node, parent: parent === id ? null : parent });
  }

  const edges = new Map<string, CodeEdge>();
  for (const edge of graph.edges) {
    const source = mapped.get(edge.source) ?? edge.source;
    const targetId = mapped.get(edge.target) ?? edge.target;
    if (source === targetId) continue;
    const key = [source, targetId, edge.kind].join(SEPARATOR);
    const existing = edges.get(key);
    if (existing) {
      existing.count = (existing.count ?? 1) + (edge.count ?? 1);
      if (edge.confidence !== 'heuristic') delete existing.confidence;
    } else {
      edges.set(key, { ...edge, source, target: targetId });
    }
  }
  return { ...graph, nodes, edges: [...edges.values()] };
}

/** Distinct neighbours of every node along the edges `use` accepts, in the directions asked. */
export function adjacencyOf(
  graph: CodeGraph,
  direction: 'both' | 'out' | 'in',
  use: (edge: CodeEdge) => boolean = (edge) => edge.kind !== 'contains',
): Map<string, Set<string>> {
  const neighbours = new Map<string, Set<string>>(graph.nodes.map((node) => [node.id, new Set<string>()]));
  for (const edge of graph.edges) {
    if (!use(edge)) continue;
    if (direction !== 'in') neighbours.get(edge.source)?.add(edge.target);
    if (direction !== 'out') neighbours.get(edge.target)?.add(edge.source);
  }
  return neighbours;
}

/** Nearest ancestor (the node itself included) accepted by `accept`, following `parent`. */
export function ancestorWhere(
  node: CodeNode,
  byId: ReadonlyMap<string, CodeNode>,
  accept: (candidate: CodeNode) => boolean,
): CodeNode | null {
  let current: CodeNode | undefined = node;
  for (let hops = 0; current && hops < 64; hops++) {
    if (accept(current)) return current;
    current = current.parent ? byId.get(current.parent) : undefined;
  }
  return null;
}

/** The edges that are among the `perNode` strongest (the most used) of one of their two ends, going out or coming in. */
export function strongestEdges(edges: readonly CodeEdge[], perNode: number): Set<CodeEdge> {
  const strongest = new Set<CodeEdge>();
  for (const side of ['source', 'target'] as const) {
    const byNode = new Map<string, CodeEdge[]>();
    for (const edge of edges) (byNode.get(edge[side]) ?? byNode.set(edge[side], []).get(edge[side])!).push(edge);
    for (const list of byNode.values()) {
      const kept = list.length <= perNode ? list : [...list].sort((a, b) => (b.count ?? 1) - (a.count ?? 1)).slice(0, perNode);
      kept.forEach((edge) => strongest.add(edge));
    }
  }
  return strongest;
}

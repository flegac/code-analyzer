import type { CodeEdge, CodeGraph, CodeNode, EdgeKind, NodeKind } from '../graph/code-graph';

const DATA: ReadonlySet<NodeKind> = new Set(['field', 'variable', 'constant']);
const OPERATIONS: ReadonlySet<NodeKind> = new Set(['function', 'method']);
const STRUCTURE: ReadonlySet<NodeKind> = new Set(['package', 'module']);

/** The graph the rules look at: who uses whom, the cluster of each node, and what holds what. */
export class GraphIndex {
  readonly nodes = new Map<string, CodeNode>();
  /** The links that are a use (not the hierarchy). */
  readonly uses: readonly CodeEdge[];
  private readonly outgoing = new Map<string, CodeEdge[]>();
  private readonly incoming = new Map<string, CodeEdge[]>();
  private readonly members = new Map<string, string[]>();

  constructor(readonly graph: CodeGraph) {
    for (const node of graph.nodes) {
      this.nodes.set(node.id, node);
      if (node.parent) this.members.set(node.parent, [...(this.members.get(node.parent) ?? []), node.id]);
    }
    this.uses = graph.edges.filter((edge) => edge.kind !== 'contains' && this.nodes.has(edge.source) && this.nodes.has(edge.target));
    for (const edge of this.uses) {
      push(this.outgoing, edge.source, edge);
      push(this.incoming, edge.target, edge);
    }
  }

  kindOf(id: string): NodeKind | undefined {
    return this.nodes.get(id)?.kind;
  }

  isData(id: string): boolean {
    const kind = this.kindOf(id);
    return kind !== undefined && DATA.has(kind);
  }

  isOperation(id: string): boolean {
    const kind = this.kindOf(id);
    return kind !== undefined && OPERATIONS.has(kind);
  }

  isStructure(id: string): boolean {
    const kind = this.kindOf(id);
    return kind !== undefined && STRUCTURE.has(kind);
  }

  /** The cluster of a node (communities), null when the nodes are not grouped. */
  clusterOf(id: string): string | null {
    const cluster = this.nodes.get(id)?.attrs?.['cluster'];
    return typeof cluster === 'string' && cluster !== 'isolated' ? cluster : null;
  }

  out(id: string, ...kinds: EdgeKind[]): readonly CodeEdge[] {
    const edges = this.outgoing.get(id) ?? [];
    return kinds.length === 0 ? edges : edges.filter((edge) => kinds.includes(edge.kind));
  }

  into(id: string, ...kinds: EdgeKind[]): readonly CodeEdge[] {
    const edges = this.incoming.get(id) ?? [];
    return kinds.length === 0 ? edges : edges.filter((edge) => kinds.includes(edge.kind));
  }

  /** What a node holds, one level down. */
  heldBy(id: string): readonly string[] {
    return this.members.get(id) ?? [];
  }

  /** The nodes of the graph with the links of some kinds, as a graph of ids. */
  successors(...kinds: EdgeKind[]): (id: string) => readonly string[] {
    return (id) => this.out(id, ...kinds).map((edge) => edge.target);
  }

  hasKind(...kinds: EdgeKind[]): boolean {
    return this.uses.some((edge) => kinds.includes(edge.kind));
  }
}

const push = (map: Map<string, CodeEdge[]>, key: string, edge: CodeEdge): void => {
  const list = map.get(key);
  if (list) list.push(edge);
  else map.set(key, [edge]);
};

export const distinct = <T>(values: Iterable<T>): T[] => [...new Set(values)];

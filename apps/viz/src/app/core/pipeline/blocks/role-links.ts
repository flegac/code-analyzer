import type { CodeEdge } from '../../../graph/model/code-graph';

const key = (...parts: string[]): string => parts.join('\u0000');

export function addLink(links: Map<string, CodeEdge>, source: string, target: string, edge: CodeEdge): void {
  const id = key(source, target, edge.kind);
  const known = links.get(id);
  if (!known) return void links.set(id, { source, target, kind: edge.kind, count: edge.count ?? 1, ...(edge.confidence ? { confidence: edge.confidence } : {}) });
  known.count = (known.count ?? 1) + (edge.count ?? 1);
  if (edge.confidence !== 'heuristic') delete known.confidence;
}

/**
 * Names the links by what they do for an interface: those going to one are its `uses`, those leaving one are its
 * `backs` (what implements it), whatever their kinds were, added up per pair. The other links are kept unless asked not to.
 */
export function byRole(edges: readonly CodeEdge[], interfaces: ReadonlySet<string>, keepOthers: boolean): CodeEdge[] {
  const links = new Map<string, CodeEdge>();
  const others: CodeEdge[] = [];
  for (const edge of edges) {
    if (interfaces.has(edge.target)) addLink(links, edge.source, edge.target, { ...edge, kind: 'uses' });
    else if (interfaces.has(edge.source)) addLink(links, edge.source, edge.target, { ...edge, kind: 'backs' });
    else if (keepOthers || edge.kind === 'contains') others.push(edge);
  }
  return [...others, ...links.values()];
}

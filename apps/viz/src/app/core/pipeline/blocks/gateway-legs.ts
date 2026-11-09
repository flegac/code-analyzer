import type { CodeEdge } from '../../graph/code-graph';

/** A use that crosses from one zone into the members of another. */
export interface Crossing {
  edge: CodeEdge;
  zone: string;
}

const key = (...parts: string[]): string => parts.join('\u0000');

function addLink(links: Map<string, CodeEdge>, source: string, target: string, edge: CodeEdge): void {
  const id = key(source, target, edge.kind);
  const known = links.get(id);
  if (!known) return void links.set(id, { source, target, kind: edge.kind, count: edge.count ?? 1, ...(edge.confidence ? { confidence: edge.confidence } : {}) });
  known.count = (known.count ?? 1) + (edge.count ?? 1);
  if (edge.confidence !== 'heuristic') delete known.confidence;
}

/** The two legs a use takes through its gateway: the user to the gateway, the gateway to the member. */
export function legs(crossings: readonly Crossing[], gateway: (zone: string) => string): { users: Map<string, CodeEdge>; members: Map<string, CodeEdge> } {
  const users = new Map<string, CodeEdge>();
  const members = new Map<string, CodeEdge>();
  for (const { edge, zone } of crossings) {
    addLink(users, edge.source, gateway(zone), edge);
    addLink(members, gateway(zone), edge.target, edge);
  }
  return { users, members };
}

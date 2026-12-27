/** One element of the code followed through it: what feeds it on one side, what takes from it on the other. */

import type { CodeGraph, CodeNode, EdgeKind } from '../../graph/model/code-graph';
import { symbolName } from './module-interface';
import { type SourceFiles, usesOf } from './sources';

const DATA: ReadonlySet<string> = new Set(['field', 'variable', 'constant']);
const TYPES: ReadonlySet<string> = new Set(['class', 'interface', 'enum']);
const CODE: ReadonlySet<string> = new Set(['function', 'method']);

export interface Element {
  id: string;
  name: string;
  kind: CodeNode['kind'];
  file: string;
}

export interface Followed {
  center: Element;
  /** What the two sides mean for this kind of element. */
  titles: { before: string; after: string };
  /** Each step further from the element: the nearest first. */
  before: readonly (readonly Element[])[];
  after: readonly (readonly Element[])[];
}

const element = (id: string, sources: SourceFiles): Element | null => {
  const node = sources.byId.get(id);
  const file = sources.fileOf(id);
  return node && file ? { id, name: symbolName(node, sources.byId), kind: node.kind, file } : null;
};

export const isFollowed = (kind: CodeNode['kind']): boolean => DATA.has(kind) || TYPES.has(kind) || CODE.has(kind);

/** The types, data and operations that can be followed. */
export function elementsOf(graph: CodeGraph, sources: SourceFiles): Element[] {
  return graph.nodes.filter((node) => isFollowed(node.kind)).flatMap((node) => element(node.id, sources) ?? []);
}

/** The elements used from the most places: where to start when nothing is picked. */
export function mostUsed(graph: CodeGraph, sources: SourceFiles, elements: readonly Element[], count = 20): Element[] {
  const users = new Map<string, Set<string>>();
  for (const edge of usesOf(graph, sources)) {
    users.set(edge.target, (users.get(edge.target) ?? new Set()).add(edge.source));
  }
  const of = (id: string): number => users.get(id)?.size ?? 0;
  return elements.filter((one) => of(one.id) > 0).sort((a, b) => of(b.id) - of(a.id) || a.name.localeCompare(b.name)).slice(0, count);
}

export function follow(graph: CodeGraph, sources: SourceFiles, id: string, depth: number): Followed | null {
  const center = element(id, sources);
  if (!center) return null;
  // a type is followed with what it holds
  const members = new Set([id]);
  if (TYPES.has(center.kind)) {
    for (const node of graph.nodes) if (node.parent && members.has(node.parent)) members.add(node.id);
  }
  const into = new Map<string, [EdgeKind, string][]>();
  const outOf = new Map<string, [EdgeKind, string][]>();
  for (const edge of usesOf(graph, sources)) {
    into.set(edge.target, [...(into.get(edge.target) ?? []), [edge.kind, edge.source]]);
    outOf.set(edge.source, [...(outOf.get(edge.source) ?? []), [edge.kind, edge.target]]);
  }
  const linked = (from: Iterable<string>, map: typeof into, kinds: readonly EdgeKind[]): string[] =>
    [...from].flatMap((one) => (map.get(one) ?? []).filter(([kind]) => kinds.includes(kind)).map(([, other]) => other));

  const steps = (first: string[], next: (level: string[]) => string[]): Element[][] => {
    const seen = new Set(members);
    const levels: Element[][] = [];
    let found = first;
    while (levels.length < depth) {
      const level = [...new Set(found)].filter((one) => !seen.has(one)).flatMap((one) => element(one, sources) ?? []);
      if (level.length === 0) break;
      level.forEach((one) => seen.add(one.id));
      levels.push(level.sort((a, b) => a.file.localeCompare(b.file) || a.name.localeCompare(b.name)));
      found = next(level.map((one) => one.id));
    }
    return levels;
  };
  const callers = (level: string[]): string[] => linked(level, into, ['calls']);

  if (CODE.has(center.kind)) {
    return { center, titles: { before: 'Called by', after: 'Calls' }, before: steps(callers([id]), callers), after: steps(linked([id], outOf, ['calls']), (level) => linked(level, outOf, ['calls'])) };
  }
  const data = DATA.has(center.kind);
  return {
    center,
    titles: data ? { before: 'Written by', after: 'Read by' } : { before: 'Built or changed by', after: 'Read or used by' },
    before: steps(linked(members, into, data ? ['writes'] : ['writes', 'calls']), callers),
    after: steps(linked(members, into, data ? ['reads'] : ['reads', 'type_of', 'extends', 'implements']), callers),
  };
}

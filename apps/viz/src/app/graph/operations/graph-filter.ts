import type { AdjacencyGraph } from '../model/graph.model';

export interface FilterConfig {
  selected?: string[];
  excluded?: string[];
  groups?: Record<string, string[]>;
}

type Matcher = (id: string) => boolean;

const GROUP_REF = '@';
const WILDCARD = '*';

export class GraphFilter {
  private readonly forbidden: ReadonlySet<string>;
  private readonly matchSelected: Matcher;
  private readonly matchExcluded: Matcher;

  constructor(
    private readonly config: FilterConfig | null,
    forbidden: Iterable<string> = [],
  ) {
    this.forbidden = new Set(forbidden);
    this.matchSelected = this.prepare(config?.selected) ?? (() => true);
    this.matchExcluded = this.prepare(config?.excluded) ?? (() => false);
  }

  apply(graph: AdjacencyGraph): AdjacencyGraph {
    if (this.config === null && this.forbidden.size === 0) return graph;

    return Object.fromEntries(
      Object.entries(graph)
        .filter(([id]) => this.accept(id))
        .map(([id, neighbors]) => [id, neighbors.filter((neighbor) => this.accept(neighbor))]),
    );
  }

  accept(id: string): boolean {
    return !this.forbidden.has(id) && this.matchSelected(id) && !this.matchExcluded(id);
  }

  private prepare(group: string[] | undefined): Matcher | null {
    if (!group?.length) return null;
    const patterns = this.expand(group).map(toRegExp);
    return (id) => patterns.some((pattern) => pattern.test(id));
  }

  private expand(group: string[], path: ReadonlySet<string> = new Set()): string[] {
    return group.flatMap((item) => {
      if (!item.startsWith(GROUP_REF)) return [item];
      const name = item.slice(1);
      const referenced = this.config?.groups?.[name];
      if (!referenced || path.has(name)) return [];
      return this.expand(referenced, new Set([...path, name]));
    });
  }
}

function toRegExp(pattern: string): RegExp {
  const escaped = pattern
    .split(WILDCARD)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${escaped}$`);
}

/** Merges nodes through `mapping` (e.g. to prune the hierarchy depth), dropping self links. */
export function reduceNodes(graph: AdjacencyGraph, mapping: (id: string) => string): AdjacencyGraph {
  const reduced = new Map<string, Set<string>>();
  const touch = (id: string) => {
    let neighbors = reduced.get(id);
    if (!neighbors) reduced.set(id, (neighbors = new Set()));
    return neighbors;
  };

  for (const [source, targets] of Object.entries(graph)) {
    const mappedSource = mapping(source);
    touch(mappedSource);
    for (const target of targets) {
      const mappedTarget = mapping(target);
      touch(mappedTarget);
      if (mappedSource !== mappedTarget) touch(mappedSource).add(mappedTarget);
    }
  }

  return Object.fromEntries([...reduced].map(([id, neighbors]) => [id, [...neighbors]]));
}

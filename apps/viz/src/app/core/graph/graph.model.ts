import type { GraphNode } from './graph-node';

export type AdjacencyGraph = Record<string, string[]>;
export type LinkLabel = 'relation' | 'hierarchy';

export interface GraphLink {
  source: string | GraphNode;
  target: string | GraphNode;
  label: LinkLabel;
  /** Edge kind (`reads`, `calls`...) when the graph is typed. */
  kind?: string;
  /** Occurrences in the code, all kinds together. */
  count?: number;
}

export const linkKey = (source: string, target: string) => `${source}\u0000${target}`;

export const endpointId = (end: string | { id: string }): string =>
  typeof end === 'string' ? end : end.id;

export class GraphModel {
  readonly nodes: string[];
  readonly links: GraphLink[];

  constructor(
    readonly label: LinkLabel,
    readonly adjacency: AdjacencyGraph,
    kinds: ReadonlyMap<string, string> = new Map(),
    counts: ReadonlyMap<string, number> = new Map(),
  ) {
    const nodes = new Set<string>();
    const links: GraphLink[] = [];
    for (const [source, targets] of Object.entries(adjacency)) {
      nodes.add(source);
      for (const target of targets) {
        nodes.add(target);
        links.push({ source, target, label, kind: kinds.get(linkKey(source, target)), count: counts.get(linkKey(source, target)) });
      }
    }
    this.nodes = [...nodes];
    this.links = links;
  }

  /** Builds the containment tree (`a.b.c`, `a.b::Class`, `a.b::Class/method`) of a relation. */
  static hierarchy(relation: GraphModel): GraphModel {
    const tree = new Map<string, Set<string>>();
    const touch = (id: string) => {
      let children = tree.get(id);
      if (!children) tree.set(id, (children = new Set()));
      return children;
    };
    const link = (parent: string, child: string) => {
      touch(child);
      touch(parent).add(child);
    };

    for (const id of relation.nodes) {
      const [prefix, suffix] = id.split('::');
      const parts = prefix ? prefix.split('.') : [];
      for (let i = 1; i < parts.length; i++) {
        link(parts.slice(0, i).join('.'), parts.slice(0, i + 1).join('.'));
      }
      if (suffix) {
        const base = parts.join('.');
        let parent = base;
        let path = `${base}::`;
        suffix.split('/').forEach((segment, index) => {
          path += index === 0 ? segment : `/${segment}`;
          link(parent, path);
          parent = path;
        });
      }
    }

    const adjacency: AdjacencyGraph = {};
    for (const [id, children] of tree) adjacency[id] = [...children];
    return new GraphModel('hierarchy', adjacency);
  }
}

/** What tells a link apart from the others between the same two nodes: its ends and its kind. */
export const linkId = (link: Pick<GraphLink, 'source' | 'target' | 'kind'>): string => `${linkKey(endpointId(link.source), endpointId(link.target))}\u0000${link.kind ?? ''}`;

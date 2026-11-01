import type { GraphNode } from '../graph/graph-node';
import { type Entry, ancestorIds } from '../pipeline/detail-cut';
import type { ClusterStrategy } from './cluster-strategy';

export type IdTree = ReadonlyMap<string, Entry>;

const MAX_DESCENT = 24;

const roots = (tree: IdTree): string[] => [...tree.values()].filter((entry) => entry.parent === null).map((entry) => entry.id);

/** A folder that only exists as the ancestor of its content, with a single child, is not worth a cluster of its own. */
function skipImplied(tree: IdTree, id: string): string {
  let current = id;
  for (let hops = 0; hops < MAX_DESCENT; hops++) {
    const entry = tree.get(current);
    if (!entry || entry.exists || entry.children.length !== 1) break;
    current = entry.children[0];
  }
  return current;
}

/**
 * The clusters of the level under `scope` (the whole graph when it is empty): the parts directly inside each of the
 * scope, or the top-level parts. A level reduced to a single cluster is opened, down to where there are several.
 */
export function frontierOf(tree: IdTree, scope: readonly string[]): string[] {
  const unique = (ids: readonly string[]) => [...new Set(ids)];
  const below = (ids: readonly string[]) => unique(ids.flatMap((id) => tree.get(id)?.children ?? []).map((child) => skipImplied(tree, child)));

  let frontier = scope.length === 0 ? unique(roots(tree).map((id) => skipImplied(tree, id))) : below(scope);
  for (let hops = 0; frontier.length === 1 && hops < MAX_DESCENT; hops++) {
    const opened = below(frontier);
    if (opened.length === 0) break;
    frontier = opened;
  }
  return frontier;
}

/** The scope one level up from `scope`: the parts that hold it, or nothing (the whole graph) when that shows the same clusters. */
export function upScope(tree: IdTree, scope: readonly string[]): string[] {
  const parents = [...new Set(scope.flatMap((id) => tree.get(id)?.parent ?? []))];
  const top = new Set(frontierOf(tree, []));
  if (parents.length === 0 || scope.every((id) => top.has(id))) return [];
  const above = new Set(frontierOf(tree, parents));
  return [...above].every((id) => top.has(id)) && above.size === top.size ? [] : parents;
}

/** The chain of folders holding `id`, outermost first, `id` last: the path shown to get back up. */
export function pathTo(tree: IdTree, id: string): string[] {
  const chain: string[] = [id];
  for (let current = tree.get(id)?.parent ?? null; current !== null && chain.length < MAX_DESCENT; current = tree.get(current)?.parent ?? null) {
    chain.unshift(current);
  }
  return chain;
}

/** A node belongs to the cluster of the level that holds it: itself or its nearest ancestor among them. */
export class HierarchyClusterStrategy implements ClusterStrategy {
  private readonly known = new Map<string, string | null>();

  constructor(private readonly frontier: ReadonlySet<string>) {}

  apply(node: GraphNode): string | null {
    const cached = this.known.get(node.id);
    if (cached !== undefined) return cached;
    const found = [node.id, ...ancestorIds(node.id)].find((id) => this.frontier.has(id)) ?? null;
    this.known.set(node.id, found);
    return found;
  }
}

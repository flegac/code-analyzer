import type { GraphNode } from '../../../graph/model/graph-node';
import { type Entry, ancestorIds } from '../../../graph/operations/detail-cut';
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

/** A cluster holding at least this share of the nodes of its level is opened: the level would otherwise be one big cluster and crumbs. */
const DOMINANT = 0.85;

/**
 * The clusters of the level under `scope` (the whole graph when it is empty): the parts directly inside each of the
 * scope, or the top-level parts. A cluster that holds most of the level (a lone top folder, say, with a few small ones
 * beside it) is opened, down to where the level is shared among several.
 */
export function frontierOf(tree: IdTree, scope: readonly string[]): string[] {
  const unique = (ids: readonly string[]) => [...new Set(ids)];
  const below = (ids: readonly string[]) => unique(ids.flatMap((id) => tree.get(id)?.children ?? []).map((child) => skipImplied(tree, child)));

  let frontier = scope.length === 0 ? unique(roots(tree).map((id) => skipImplied(tree, id))) : below(scope);
  const sizeOf = (id: string) => tree.get(id)?.size ?? 0;
  for (let hops = 0; hops < MAX_DESCENT && frontier.length > 0; hops++) {
    const total = frontier.reduce((sum, id) => sum + sizeOf(id), 0);
    const biggest = frontier.reduce((best, id) => (sizeOf(id) > sizeOf(best) ? id : best));
    const opened = below([biggest]);
    if (opened.length === 0 || (frontier.length > 1 && sizeOf(biggest) < DOMINANT * total)) break;
    frontier = unique([...frontier.filter((id) => id !== biggest), ...opened]);
  }
  return frontier;
}

/**
 * The dense groups of the tree: the branching parts of at least `minSize` nodes none of whose own parts is as big. A
 * chain of folders, or a part that only wraps one bigger part, stays a thread leading to them, never a cluster.
 */
export function denseClustersOf(tree: IdTree, minSize: number): string[] {
  const found: string[] = [];
  const visit = (id: string, hops: number): void => {
    const entry = tree.get(id);
    if (!entry || entry.size < minSize || hops > MAX_DESCENT) return;
    const parts = entry.children.map((child) => skipImplied(tree, child));
    const bigParts = parts.filter((part) => (tree.get(part)?.size ?? 0) >= minSize);
    if (parts.length >= 2 && bigParts.length === 0) found.push(id);
    else bigParts.forEach((part) => visit(part, hops + 1));
  };
  roots(tree).forEach((id) => visit(skipImplied(tree, id), 0));
  return found;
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

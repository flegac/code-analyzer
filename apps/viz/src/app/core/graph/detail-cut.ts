import { Heap } from '../../shared/util/heap';

/**
 * The ids a node sits in, nearest first: `a.b.c::Class/member` is in `a.b.c::Class`, then in the file `a.b.c`,
 * then in the folders `a.b` and `a`.
 */
export function ancestorIds(id: string): string[] {
  const chain: string[] = [];
  const split = id.indexOf('::');
  let module = id;
  if (split >= 0) {
    module = id.slice(0, split);
    const path = id.slice(split + 2).split('/');
    for (let length = path.length - 1; length >= 1; length--) chain.push(`${module}::${path.slice(0, length).join('/')}`);
    chain.push(module);
  }
  const folders = module.split('.');
  for (let length = folders.length - 1; length >= 1; length--) chain.push(folders.slice(0, length).join('.'));
  return chain;
}

export interface Cut {
  /** The node each id stands for: itself, or the ancestor it is merged into. */
  coverOf: ReadonlyMap<string, string>;
  /** Ids that stand for several, with how many they hold. */
  members: ReadonlyMap<string, number>;
  /** Ids of the cut that no node of the graph has: folders that only exist as the common ancestor of their content. */
  virtual: ReadonlySet<string>;
}

export interface Entry {
  id: string;
  parent: string | null;
  children: string[];
  exists: boolean;
  depth: number;
  size: number;
}

/**
 * Cuts the tree of the ids so that at most `budget` nodes remain, as detailed as it can be: it starts from the
 * top level and opens the folders level by level, the biggest first, as long as they fit. What stays closed
 * stands for everything below it. A budget of 0, or a graph that already fits, gives every id as itself.
 */
export function detailCut(ids: readonly string[], budget: number): Cut {
  const everything: Cut = { coverOf: new Map(ids.map((id) => [id, id])), members: new Map(), virtual: new Set() };
  if (budget <= 0 || ids.length <= budget) return everything;

  const entries = idTree(ids);
  const roots = [...entries.values()].filter((entry) => entry.parent === null);
  const expanded = new Set<string>();
  const queue = new Heap<Entry>((a, b) => a.depth < b.depth || (a.depth === b.depth && a.size > b.size));
  let shown = 0;
  for (const root of roots) {
    shown += 1;
    if (root.children.length > 0) queue.push(root);
  }

  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    // opening a folder that exists keeps it and adds its children, one that does not exist is replaced by them
    const extra = next.exists ? next.children.length : next.children.length - 1;
    if (shown + extra > budget) continue;
    shown += extra;
    expanded.add(next.id);
    for (const child of next.children) {
      const entry = entries.get(child);
      if (entry && entry.children.length > 0) queue.push(entry);
    }
  }

  const coverOf = new Map<string, string>();
  const cover = (entry: Entry): string => {
    if (expanded.has(entry.id) || entry.parent === null || expanded.has(entry.parent)) return entry.id;
    const known = coverOf.get(entry.parent);
    if (known) return known;
    const parent = entries.get(entry.parent);
    return parent ? cover(parent) : entry.id;
  };
  const members = new Map<string, number>();
  const virtual = new Set<string>();
  for (const id of ids) {
    const entry = entries.get(id);
    const target = entry ? cover(entry) : id;
    coverOf.set(id, target);
    members.set(target, (members.get(target) ?? 0) + 1);
    if (!entries.get(target)?.exists) virtual.add(target);
  }
  for (const [id, count] of [...members]) if (count <= 1 && !virtual.has(id)) members.delete(id);
  return { coverOf, members, virtual };
}

/** The tree the ids make by being inside one another (folder, file, class, member), folders that are only implied included. */
export function idTree(ids: readonly string[]): Map<string, Entry> {
  const entries = new Map<string, Entry>();
  const exists = new Set(ids);
  const ensure = (id: string): Entry => {
    let entry = entries.get(id);
    if (!entry) {
      entry = { id, parent: null, children: [], exists: exists.has(id), depth: 0, size: 0 };
      entries.set(id, entry);
    }
    return entry;
  };

  // a part met first as the ancestor of another is already linked to what holds it when its own id comes
  const linked = new Set<string>();
  for (const id of ids) {
    let current = ensure(id);
    for (const ancestor of ancestorIds(id)) {
      const known = entries.has(ancestor);
      const above = ensure(ancestor);
      if (!linked.has(current.id)) {
        linked.add(current.id);
        current.parent = ancestor;
        above.children.push(current.id);
      }
      if (known) break;
      current = above;
    }
  }

  // sizes (members of the subtree, itself included when it exists) and depths, from the roots down
  const roots = [...entries.values()].filter((entry) => entry.parent === null);
  const order: Entry[] = [];
  const stack = roots.map((root) => root);
  for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
    order.push(entry);
    for (const child of entry.children) {
      const found = entries.get(child);
      if (found) {
        found.depth = entry.depth + 1;
        stack.push(found);
      }
    }
  }
  for (const entry of order.reverse()) {
    entry.size += entry.exists ? 1 : 0;
    const parent = entry.parent === null ? undefined : entries.get(entry.parent);
    if (parent) parent.size += entry.size;
  }
  return entries;
}

/** The place of the cluster looked at among the others: itself, the one that holds it and those it holds. */

export interface LevelSphere {
  id: string;
  parent: string | null;
  /** 0 for the whole project, which is not a level to mark. */
  depth: number;
  shown?: boolean;
}

/**
 * The spheres that are levels of their own: those drawn, and the outermost ones. A folder holding only another one is
 * passed through, what it holds going to the sphere around it.
 */
export function seenSpheres<T extends LevelSphere>(spheres: readonly T[]): T[] {
  const byId = new Map(spheres.map((sphere) => [sphere.id, sphere] as const));
  const seen = (sphere: T): boolean => sphere.depth === 0 || sphere.shown !== false;
  return spheres.filter(seen).map((sphere) => {
    let above = byId.get(sphere.parent ?? '');
    while (above && !seen(above)) above = byId.get(above.parent ?? '');
    return { ...sphere, parent: above?.id ?? null };
  });
}

export interface Levels<T> {
  current: T;
  parent: T | null;
  children: readonly T[];
}

/** The sphere `id` with its parent and children; null when it is not drawn. */
export function levelsAround<T extends LevelSphere>(spheres: readonly T[], id: string): Levels<T> | null {
  const marked = spheres.filter((sphere) => sphere.depth >= 1 && sphere.shown !== false);
  const current = marked.find((sphere) => sphere.id === id);
  if (!current) return null;
  return { current, parent: marked.find((sphere) => sphere.id === current.parent) ?? null, children: marked.filter((sphere) => sphere.parent === current.id) };
}

/** More elements than this cannot be told apart in one view: the cluster is then opened by coming closer, as the others. */
export const MAX_KEPT = 150;

/** The elements of the cluster looked at, drawn whatever their size so that it is seen whole; `paths` go from the outermost cluster to the element. */
export function keptWhole(paths: readonly (readonly { id: string }[])[], cluster: string): ReadonlySet<string> {
  const found = paths.filter((path) => path.slice(0, -1).some((step) => step.id === cluster)).map((path) => path.at(-1)!.id);
  return new Set(found.length <= MAX_KEPT ? found : []);
}

export interface Scope {
  /** The cluster looked at, the one holding it, those beside it and those inside it. */
  clusters: ReadonlySet<string>;
  /** The elements of the cluster looked at, and those the one holding it has of its own. */
  nodes: ReadonlySet<string>;
  /** The one holding them all; null at the outermost level, where that is the sub-project. */
  holder: string | null;
}

/** What is left in view with an element of `holder` picked: what the holder holds, and nothing else. */
export function scopeInside(paths: readonly (readonly { id: string }[])[], holder: string): Scope | null {
  const clusters = new Set([holder]);
  const nodes = new Set<string>();
  for (const path of paths) {
    const held = path.slice(0, -1);
    const level = held.findIndex((step) => step.id === holder);
    if (level < 0) continue;
    if (held[level + 1]) clusters.add(held[level + 1].id);
    else nodes.add(path.at(-1)!.id);
  }
  return nodes.size > 0 || clusters.size > 1 ? { clusters, nodes, holder } : null;
}

/** What is left in view around the cluster looked at; null when nothing is under `cluster`. `paths` go from the outermost cluster to the element. */
export function scopeAround(paths: readonly (readonly { id: string }[])[], cluster: string): Scope | null {
  const found = paths.find((path) => path.slice(0, -1).some((step) => step.id === cluster));
  if (!found) return null;
  const level = found.findIndex((step) => step.id === cluster);
  const parent = level > 0 ? found[level - 1].id : null;
  const clusters = new Set([cluster, ...(parent === null ? [] : [parent])]);
  const nodes = new Set<string>();
  for (const path of paths) {
    const held = path.slice(0, -1);
    const element = path.at(-1)!.id;
    if (held[level]?.id === cluster) {
      nodes.add(element);
      if (held[level + 1]) clusters.add(held[level + 1].id);
    } else if (parent === null) {
      if (held[0]) clusters.add(held[0].id);
    } else if (held[level - 1]?.id === parent) {
      if (held[level]) clusters.add(held[level].id);
      else nodes.add(element);
    }
  }
  return { clusters, nodes, holder: parent };
}

import type { Point } from './cluster-bounds';
import { type Ball, enclosingBall } from './enclosing-sphere';
import { confined } from './sibling-room';

/** A cluster of the layout: the room it was given, and the cluster it is in. */
export interface LayoutCluster extends Ball {
  id: string;
  parent: string | null;
}

/** A cluster as drawn: the room taken by what it holds, and the nearest drawn cluster around it. */
export interface DrawnCluster<C extends LayoutCluster = LayoutCluster> {
  cluster: C;
  ball: Ball;
  parent: C | null;
  /** The cluster of the layout it is in, drawn or not. */
  container: C | null;
  /** False for the sub-cluster of an envelope, drawn as one with it. */
  shown: boolean;
}

/** A cluster holding nothing else than one sub-cluster and this many nodes around it is drawn as one with it. */
export const FOLD_UP_TO = 8;

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * The spheres to draw for the clusters of the layout (outermost first, as the layout lists them; ids repeat from one
 * project to the next), from the inside out: each is the smallest sphere around its own nodes (`nodesOf`, as balls) and
 * the spheres of its sub-clusters, `pad` further. Siblings never overlap: one that would is kept inside the room the
 * layout gave it, where it cannot. A cluster that is only an envelope (one sub-cluster and a few nodes around it) would
 * be a sphere around the same thing: its sub-cluster is not shown.
 */
export function drawnClusters<C extends LayoutCluster>(clusters: readonly C[], nodesOf: (cluster: C) => readonly Ball[], pad: number, apart = true): DrawnCluster<C>[] {
  const parentOf = parents(clusters);
  const children = new Map<C | null, C[]>();
  for (const cluster of clusters) children.set(parentOf.get(cluster)!, [...(children.get(parentOf.get(cluster)!) ?? []), cluster]);
  const balls = new Map<C, Ball>();
  const contents = new Map<C, Ball[]>();
  const folded = new Set<C>();

  const measure = (cluster: C): void => {
    const subs = children.get(cluster) ?? [];
    subs.forEach(measure);
    if (apart) separate(subs, balls, contents, pad);
    const own = nodesOf(cluster);
    if (subs.length === 1 && own.length <= FOLD_UP_TO) folded.add(subs[0]);
    const content = [...own, ...subs.map((sub) => balls.get(sub)!)];
    contents.set(cluster, content);
    const tight = enclosingBall(content);
    balls.set(cluster, { center: tight.center, radius: tight.radius + pad });
  };
  const tops = children.get(null) ?? [];
  tops.forEach(measure);
  if (apart) separate(tops, balls, contents, pad);

  const drawnParent = (cluster: C): C | null => {
    let above = parentOf.get(cluster)!;
    while (above !== null && folded.has(above)) above = parentOf.get(above)!;
    return above;
  };
  return clusters.map((cluster) => ({ cluster, ball: balls.get(cluster)!, parent: drawnParent(cluster), container: parentOf.get(cluster)!, shown: !folded.has(cluster) }));
}

/** The cluster each one is in: the last one listed before it under its parent's id, the layout listing a parent before what it holds. */
function parents<C extends LayoutCluster>(clusters: readonly C[]): Map<C, C | null> {
  const latest = new Map<string, C>();
  const found = new Map<C, C | null>();
  for (const cluster of clusters) {
    found.set(cluster, cluster.parent === null ? null : (latest.get(cluster.parent) ?? null));
    latest.set(cluster.id, cluster);
  }
  return found;
}

/** Siblings whose spheres meet are drawn inside their room of the layout instead, which never meet; until none meet. */
function separate<C extends LayoutCluster>(siblings: readonly C[], balls: Map<C, Ball>, contents: ReadonlyMap<C, readonly Ball[]>, pad: number): void {
  const kept = new Set<C>();
  for (let changed = true; changed; ) {
    changed = false;
    for (const [index, a] of siblings.entries()) {
      for (const b of siblings.slice(index + 1)) {
        const [one, other] = [balls.get(a)!, balls.get(b)!];
        if (distance(one.center, other.center) >= one.radius + other.radius) continue;
        for (const cluster of [a, b].filter((sibling) => !kept.has(sibling))) {
          balls.set(cluster, confined(contents.get(cluster) ?? [], pad, cluster));
          kept.add(cluster);
          changed = true;
        }
      }
    }
  }
}

/**
 * What is too small on the screen to be read is not drawn: a node whose text would not be legible, and, of the spheres,
 * those left with nothing to show are drawn plain in their place.
 */

import type { Point } from './cluster-bounds';

/** A cluster of the layout with the sphere it is drawn as. */
export interface Sphere {
  id: string;
  parent: string | null;
  center: Point;
  radius: number;
  /** 0 for the whole project, 1 for its clusters, 2 for the sub-clusters. */
  depth: number;
  shown?: boolean;
}

/** Height on the screen, in pixels, of a line of text from which a node is drawn, and under which it goes: apart, so that it does not flicker. */
export const TEXT_SHOW_PX = 7;
export const TEXT_HIDE_PX = 5.5;
/** The same for the diameter of a sphere, from which the spheres deeper than the sub-clusters are drawn inside it. */
export const OPEN_PX = 260;
export const CLOSE_PX = 200;

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** What a sphere is known by from one drawing to the next, as it moves. */
export const sphereKey = ({ parent, id }: Sphere): string => `${parent}/${id}`;

/** The spheres that can close: all but the one of a whole project. */
export const closable = <T extends Sphere>(spheres: readonly T[]): T[] => spheres.filter((sphere) => sphere.depth >= 1 && sphere.shown !== false);

/** The smallest sphere each node is in: the one it disappears into. Nodes in none are left out. */
export function holders<T extends Sphere>(nodes: readonly ({ id: string } & Point)[], spheres: readonly T[]): Map<string, T> {
  const smallestFirst = [...spheres].sort((a, b) => a.radius - b.radius);
  const found = new Map<string, T>();
  for (const node of nodes) {
    const holder = smallestFirst.find((sphere) => distance(node, sphere.center) <= sphere.radius);
    if (holder) found.set(node.id, holder);
  }
  return found;
}

/**
 * The spheres closed as seen by `eye`. `pixels` is the size on the screen of a length of 1 seen from a distance of 1;
 * `before` holds the keys of those closed last time.
 */
export function closedSpheres<T extends Sphere>(spheres: readonly T[], eye: Point, pixels: number, before: ReadonlySet<string>): Set<T> {
  const closed = new Set<T>();
  for (const sphere of spheres) {
    const away = distance(eye, sphere.center);
    // from inside, it is what is looked at
    if (away <= sphere.radius) continue;
    if ((2 * sphere.radius * pixels) / away < (before.has(sphereKey(sphere)) ? OPEN_PX : CLOSE_PX)) closed.add(sphere);
  }
  return closed;
}

/**
 * The nodes whose text is too small to be read from `eye`. `line` is the height of a line of text in the scene, `pixels`
 * the size on the screen of a length of 1 seen from a distance of 1, `before` the nodes left out last time.
 */
export function unreadable<N extends { id: string } & Point>(nodes: readonly N[], eye: Point, pixels: number, line: number, before: ReadonlySet<string>, zoom: (node: N) => number = () => 1): Set<string> {
  const found = new Set<string>();
  for (const node of nodes) {
    const size = (line * zoom(node) * pixels) / Math.max(distance(eye, node), 1e-6);
    if (size < (before.has(node.id) ? TEXT_SHOW_PX : TEXT_HIDE_PX)) found.add(node.id);
  }
  return found;
}

/**
 * Hides the nodes built but left out, and shows the others. They are kept rather than dropped: building them again is
 * what made opening a cluster slow.
 */
export function drawOnly<T extends { meshes: { setDrawn?(drawn: boolean): void } | null }>(nodes: readonly T[], isOut: (node: T) => boolean): void {
  for (const node of nodes) node.meshes?.setDrawn?.(!isOut(node));
}

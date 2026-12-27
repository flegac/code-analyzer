/**
 * The clusters inside one, rearranged so that the one looked at is as big as possible: it takes the middle of the
 * sphere holding them, which does not move, and the others shrink to a ring around it.
 */

export interface Vec {
  x: number;
  y: number;
  z: number;
}

export interface Round {
  center: Vec;
  radius: number;
}

export interface Group extends Round {
  id: string;
  /** Its place in the order of the walk, which is that of the ring. */
  rank: number;
}

/** The plane the ring is in, as two unit vectors: the one the screen was in, so that nothing of it hides the middle. */
export interface Plane {
  right: Vec;
  up: Vec;
}

/** The biggest radius of a cluster of the ring, as a share of the radius of the sphere holding all. */
const RING_SHARE = 0.14;
/** Room left between the spheres. */
const AIR = 0.95;

const minus = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });

/**
 * Where each group goes and how big it becomes. The ring goes clockwise from the top in the order of the ranks, and
 * every group keeps its place in it whichever is looked at, the one looked at leaving its place empty.
 */
export function fisheye(holder: Round, groups: readonly Group[], current: string, plane: Plane): Map<string, Round> {
  const ordered = [...groups].sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
  const half = Math.sin(Math.PI / Math.max(ordered.length, 2));
  const ring = holder.radius * Math.min(RING_SHARE, half / (1 + half));
  const reach = holder.radius - ring;
  const biggest = Math.max(...ordered.map((group) => group.radius), 1e-9);
  return new Map(
    ordered.map((group, index) => {
      if (group.id === current) return [group.id, { center: holder.center, radius: (reach - ring) * AIR }] as const;
      const at = Math.PI / 2 - (2 * Math.PI * index) / ordered.length;
      const [along, above] = [reach * Math.cos(at), reach * Math.sin(at)];
      const center = {
        x: holder.center.x + along * plane.right.x + above * plane.up.x,
        y: holder.center.y + along * plane.right.y + above * plane.up.y,
        z: holder.center.z + along * plane.right.z + above * plane.up.z,
      };
      // the bigger clusters stay a little bigger
      return [group.id, { center, radius: ring * AIR * (0.55 + 0.45 * (group.radius / biggest)) }] as const;
    }),
  );
}

/** Where a point of the sphere `from` is in the sphere `to`, and how much what is there is scaled. */
export function carried(point: Vec, from: Round, to: Round): Vec & { zoom: number } {
  const zoom = from.radius > 0 ? to.radius / from.radius : 1;
  const offset = minus(point, from.center);
  return { x: to.center.x + offset.x * zoom, y: to.center.y + offset.y * zoom, z: to.center.z + offset.z * zoom, zoom };
}

/**
 * The elements of the holder, gathered by the cluster right inside it that they are in ('' for its own). `chains` go
 * from the sphere of each element outwards. Only those of the sub-project of `current`: the sub-projects share the id
 * of the sphere holding their clusters.
 */
export function heldBy<N>(elements: readonly N[], chain: (element: N) => readonly string[], project: (element: N) => string | null, current: string, holder: string): Map<string, N[]> {
  const found = elements.flatMap((element) => {
    const ids = chain(element);
    const level = ids.indexOf(holder);
    return level < 0 ? [] : [{ element, group: level === 0 ? '' : ids[level - 1] }];
  });
  const looked = found.find((one) => one.group === current);
  const held = new Map<string, N[]>();
  if (!looked) return held;
  const home = project(looked.element);
  for (const { element, group } of found) {
    if (project(element) !== home) continue;
    const list = held.get(group);
    if (list) list.push(element);
    else held.set(group, [element]);
  }
  return held;
}

export interface SeparationOptions {
  iterations?: number;
  /** Share added to the sum of two reaches before two points count as apart. */
  spacing?: number;
}

const DEFAULT_ITERATIONS = 80;
const DEFAULT_SPACING = 1.1;
/** Overlaps below this share of the room needed are left as they are. */
const TOLERANCE = 0.02;

/**
 * Moves apart the points of a sphere whose discs of radius `reaches[i]` overlap, each along the sphere and the least it
 * takes. `directions` holds the unit vectors (x, y, z) of the points, changed in place; `radii[i]` is the radius of the
 * sphere point `i` is on, and only points of the same sphere (same `groups` value) with a reach are compared. Nothing moves when
 * nothing overlaps; when there is not room for all, the overlaps are shared out.
 */
export function separateOnSphere(
  directions: Float64Array,
  groups: readonly number[],
  radii: ArrayLike<number>,
  reaches: ArrayLike<number>,
  { iterations = DEFAULT_ITERATIONS, spacing = DEFAULT_SPACING }: SeparationOptions = {},
): void {
  const members = new Map<number, number[]>();
  groups.forEach((group, index) => {
    if (reaches[index] > 0) members.set(group, [...(members.get(group) ?? []), index]);
  });

  for (const list of members.values()) {
    if (list.length < 2) continue;
    for (let step = 0; step < iterations; step++) {
      let worst = 0;
      for (let first = 0; first < list.length; first++) {
        for (let second = first + 1; second < list.length; second++) {
          worst = Math.max(worst, push(directions, list[first], list[second], radii[list[first]], (reaches[list[first]] + reaches[list[second]]) * spacing));
        }
      }
      if (worst < TOLERANCE) break;
    }
  }
}

/** Parts two points by half the missing room each; returns the missing share of the room needed. */
function push(directions: Float64Array, a: number, b: number, radius: number, needed: number): number {
  const at = a * 3;
  const to = b * 3;
  let dx = directions[at] - directions[to];
  let dy = directions[at + 1] - directions[to + 1];
  let dz = directions[at + 2] - directions[to + 2];
  let chord = Math.hypot(dx, dy, dz);
  if (chord * radius >= needed) return 0;
  if (chord < 1e-9) {
    // on top of one another: parted along a direction of their own
    dx = ((a % 7) - 3) / 7 || 0.1;
    dy = ((b % 5) - 2) / 5 || 0.1;
    dz = 0.1;
    chord = Math.hypot(dx, dy, dz);
  }
  const missing = (needed - Math.hypot(directions[at] - directions[to], directions[at + 1] - directions[to + 1], directions[at + 2] - directions[to + 2]) * radius) / radius;
  const shift = missing / 2 / chord;
  for (const [index, sign] of [[at, 1], [to, -1]] as const) {
    directions[index] += dx * shift * sign;
    directions[index + 1] += dy * shift * sign;
    directions[index + 2] += dz * shift * sign;
    const norm = Math.hypot(directions[index], directions[index + 1], directions[index + 2]) || 1;
    directions[index] /= norm;
    directions[index + 1] /= norm;
    directions[index + 2] /= norm;
  }
  return needed > 0 ? missing * radius / needed : 0;
}

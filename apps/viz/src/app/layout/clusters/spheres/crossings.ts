/** A link between two spheres (by index), with its weight between 0 and 1. */
export interface Tie {
  a: number;
  b: number;
  weight: number;
}

/** What a link running through a sphere that is neither of its ends costs, compared with a crossing of two links. */
const THROUGH = 0.5;
/** Links beyond this number (the weakest first) are not looked at: the cost grows with their square. */
const MAX_TIES = 150;
const SWEEPS = 4;
/** How much bigger than at the start the arrangement may get for the sake of fewer crossings. */
const GROWTH = 1.04;
/** Two spheres are only exchanged when neither is more than this many times the other's size: the places fit. */
const SIMILAR = 1.6;
/** Exchanges that are tried out with their repair, at most: each one costs a few packing passes. */
const MAX_REPAIRS = 120;
const REPAIR_PASSES = 8;

/** The strongest links between the spheres, weights scaled by the strongest. */
export function tiesOf(ids: readonly string[], weights: ReadonlyMap<string, number>, keyOf: (a: string, b: string) => string): Tie[] {
  const strongest = Math.max(1e-9, ...weights.values());
  const ties: Tie[] = [];
  for (let a = 0; a < ids.length; a++) {
    for (let b = a + 1; b < ids.length; b++) {
      const weight = weights.get(keyOf(ids[a], ids[b])) ?? 0;
      if (weight > 0) ties.push({ a, b, weight: weight / strongest });
    }
  }
  return ties.sort((x, y) => y.weight - x.weight).slice(0, MAX_TIES);
}

const cross = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

/** True when the segments AB and CD cross, the ends not counting. */
function crosses(position: Float64Array, a: number, b: number, c: number, d: number): boolean {
  const [ax, ay, bx, by, cx, cy, dx, dy] = [position[a * 3], position[a * 3 + 1], position[b * 3], position[b * 3 + 1], position[c * 3], position[c * 3 + 1], position[d * 3], position[d * 3 + 1]];
  const d1 = cross(ax, ay, bx, by, cx, cy);
  const d2 = cross(ax, ay, bx, by, dx, dy);
  const d3 = cross(cx, cy, dx, dy, ax, ay);
  const d4 = cross(cx, cy, dx, dy, bx, by);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Distance from the point to the segment AB. */
function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const [vx, vy] = [bx - ax, by - ay];
  const length = vx * vx + vy * vy;
  const along = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / length));
  return Math.hypot(px - (ax + along * vx), py - (ay + along * vy));
}

/**
 * What the links cost in the plane: each pair of links that cross counts the product of their weights, each link that
 * runs through a sphere (or the sun at the origin) that is not one of its ends counts its weight, eased.
 */
export function crossingCost(position: Float64Array, sizes: readonly number[], sunSize: number, ties: readonly Tie[]): number {
  let cost = 0;
  for (let i = 0; i < ties.length; i++) {
    const { a, b, weight } = ties[i];
    for (let j = i + 1; j < ties.length; j++) {
      const other = ties[j];
      if (other.a === a || other.a === b || other.b === a || other.b === b) continue;
      if (crosses(position, a, b, other.a, other.b)) cost += weight * other.weight;
    }
    const [ax, ay, bx, by] = [position[a * 3], position[a * 3 + 1], position[b * 3], position[b * 3 + 1]];
    for (let k = 0; k < sizes.length; k++) {
      if (k === a || k === b) continue;
      if (distanceToSegment(position[k * 3], position[k * 3 + 1], ax, ay, bx, by) < sizes[k] * 0.8) cost += weight * THROUGH;
    }
    if (sunSize > 0 && distanceToSegment(0, 0, ax, ay, bx, by) < sunSize * 0.8) cost += weight * THROUGH;
  }
  return cost;
}

/** The radius of the circle, around the origin when there is a sun, holding every sphere. */
function reach(position: Float64Array, sizes: readonly number[], sunSize: number): number {
  if (sunSize > 0) return sizes.reduce((far, size, i) => Math.max(far, Math.hypot(position[i * 3], position[i * 3 + 1]) + size), sunSize);
  let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
  sizes.forEach((size, i) => {
    minX = Math.min(minX, position[i * 3] - size);
    maxX = Math.max(maxX, position[i * 3] + size);
    minY = Math.min(minY, position[i * 3 + 1] - size);
    maxY = Math.max(maxY, position[i * 3 + 1] + size);
  });
  return Math.hypot(maxX - minX, maxY - minY) / 2;
}

/**
 * Fewer crossings, by exchanging the places of two spheres when that makes the links tangle less; the overlaps the
 * exchange makes are parted by `repair`, and an exchange that still costs more, or makes the arrangement bigger, is
 * given up. The packing alone decides who stands next to whom by how much they are related: this decides which way
 * round, so that links neither cross each other nor run through a sphere. Always the same result for the same input.
 */
export function untangle(position: Float64Array, sizes: readonly number[], sunSize: number, ties: readonly Tie[], repair: () => void, overlapping: () => boolean): void {
  if (ties.length < 2 || sizes.length < 3) return;
  const count = sizes.length;
  const swap = (i: number, j: number): void => {
    for (let axis = 0; axis < 2; axis++) [position[i * 3 + axis], position[j * 3 + axis]] = [position[j * 3 + axis], position[i * 3 + axis]];
  };
  let cost = crossingCost(position, sizes, sunSize, ties);
  const limit = reach(position, sizes, sunSize) * GROWTH;
  let repairs = 0;
  for (let sweep = 0; sweep < SWEEPS && cost > 0; sweep++) {
    let improved = false;
    for (let i = 0; i < count && cost > 0; i++) {
      for (let j = i + 1; j < count && repairs < MAX_REPAIRS; j++) {
        if (Math.max(sizes[i], sizes[j]) > SIMILAR * Math.min(sizes[i], sizes[j])) continue;
        const before = Float64Array.from(position);
        swap(i, j);
        // a cheap look first: the exchange is only worth repairing when the links alone are better for it
        if (crossingCost(position, sizes, sunSize, ties) >= cost - 1e-9) {
          position.set(before);
          continue;
        }
        repairs++;
        for (let pass = 0; pass < REPAIR_PASSES; pass++) repair();
        const after = crossingCost(position, sizes, sunSize, ties);
        if (after < cost - 1e-9 && !overlapping() && reach(position, sizes, sunSize) <= limit) {
          cost = after;
          improved = true;
        } else {
          position.set(before);
        }
      }
    }
    if (!improved) break;
  }
}

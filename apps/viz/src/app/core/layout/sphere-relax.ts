export interface RelaxLink {
  a: number;
  b: number;
  weight: number;
}

export interface RelaxOptions {
  iterations?: number;
}

const DEFAULT_ITERATIONS = 60;

/**
 * Moves points of the unit sphere so that linked ones come close and the others of the same group stay apart (a
 * Fruchterman-Reingold layout bound to the sphere). `directions` holds x, y, z of each point, unit vectors, and is
 * changed in place; `groups[i]` says which points repel one another (the points of one sphere). The same input always
 * gives the same output.
 */
export function relaxOnSphere(directions: Float64Array, groups: readonly number[], links: readonly RelaxLink[], { iterations = DEFAULT_ITERATIONS }: RelaxOptions = {}): void {
  const count = groups.length;
  if (count < 3 || links.length === 0) return;

  const members = new Map<number, number[]>();
  groups.forEach((group, index) => members.set(group, [...(members.get(group) ?? []), index]));
  const ideal = new Float64Array(count);
  for (const list of members.values()) for (const index of list) ideal[index] = Math.sqrt((4 * Math.PI) / list.length);

  const maxWeight = Math.max(...links.map((link) => link.weight));
  const move = new Float64Array(count * 3);
  for (let step = 0; step < iterations; step++) {
    const temperature = 0.35 * (1 - step / iterations) + 0.01;
    move.fill(0);

    for (const list of members.values()) repel(directions, list, ideal[list[0]], move);
    for (const { a, b, weight } of links) {
      const pull = 0.5 + 1.5 * Math.sqrt(weight / maxWeight);
      let dx = directions[b * 3] - directions[a * 3];
      let dy = directions[b * 3 + 1] - directions[a * 3 + 1];
      let dz = directions[b * 3 + 2] - directions[a * 3 + 2];
      const distance = Math.hypot(dx, dy, dz);
      if (distance === 0) continue;
      // the pull grows with the distance, and fades as the ideal gap is reached
      const force = (pull * distance * distance) / ideal[a];
      dx = (dx / distance) * force;
      dy = (dy / distance) * force;
      dz = (dz / distance) * force;
      move[a * 3] += dx;
      move[a * 3 + 1] += dy;
      move[a * 3 + 2] += dz;
      move[b * 3] -= dx;
      move[b * 3 + 1] -= dy;
      move[b * 3 + 2] -= dz;
    }

    for (let index = 0; index < count; index++) {
      const at = index * 3;
      const length = Math.hypot(move[at], move[at + 1], move[at + 2]);
      if (length > 0) {
        const scale = Math.min(length, temperature) / length;
        directions[at] += move[at] * scale;
        directions[at + 1] += move[at + 1] * scale;
        directions[at + 2] += move[at + 2] * scale;
      }
      const norm = Math.hypot(directions[at], directions[at + 1], directions[at + 2]) || 1;
      directions[at] /= norm;
      directions[at + 1] /= norm;
      directions[at + 2] /= norm;
    }
  }
}

/** Pushes apart the points of one group that are closer than three ideal gaps, found through a grid. */
function repel(directions: Float64Array, list: readonly number[], ideal: number, move: Float64Array): void {
  const reach = 3 * ideal;
  const cell = Math.max(reach, 1e-3);
  const grid = new Map<string, number[]>();
  const keyOf = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  for (const index of list) {
    const key = keyOf(directions[index * 3], directions[index * 3 + 1], directions[index * 3 + 2]);
    const bucket = grid.get(key);
    if (bucket) bucket.push(index);
    else grid.set(key, [index]);
  }

  for (const index of list) {
    const x = directions[index * 3];
    const y = directions[index * 3 + 1];
    const z = directions[index * 3 + 2];
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    const cz = Math.floor(z / cell);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++) {
          for (const other of grid.get(`${cx + i},${cy + j},${cz + k}`) ?? []) {
            if (other <= index) continue;
            let dx = x - directions[other * 3];
            let dy = y - directions[other * 3 + 1];
            let dz = z - directions[other * 3 + 2];
            let distance = Math.hypot(dx, dy, dz);
            if (distance >= reach) continue;
            if (distance === 0) {
              // two points on top of one another are parted along a direction of their own
              dx = ((index % 7) - 3) / 7 || 0.1;
              dy = ((other % 5) - 2) / 5 || 0.1;
              dz = 0.1;
              distance = Math.hypot(dx, dy, dz);
            }
            const force = (ideal * ideal) / Math.max(distance, 1e-3);
            const fx = (dx / distance) * force;
            const fy = (dy / distance) * force;
            const fz = (dz / distance) * force;
            move[index * 3] += fx;
            move[index * 3 + 1] += fy;
            move[index * 3 + 2] += fz;
            move[other * 3] -= fx;
            move[other * 3 + 1] -= fy;
            move[other * 3 + 2] -= fz;
          }
        }
  }
}

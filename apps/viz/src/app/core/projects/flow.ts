import type { Point } from '../cluster/cluster-bounds';

/** The key of a use between two systems: `user` uses `used`. */
export const directedKey = (user: string, used: string): string => `${user}\u0000${used}`;

/** Reading direction on the screen: to the right and down (the y axis of the scene points up). */
const AXIS = { x: Math.SQRT1_2, y: -Math.SQRT1_2 } as const;
/** Spacing wanted along the axis between a user and what it uses, as a share of their two sizes. */
const SPACING = 0.25;
const TURN_STEPS = 36;
/** How much a layout wider than tall counts against the reading direction when choosing how to turn it: the screen is wider than tall. */
const WIDE_BONUS = 0.1;

/** One system uses another, with the weight of the use between 0 and 1. */
export interface FlowPair {
  user: string;
  used: string;
  weight: number;
}

/** The uses between the given systems, weights scaled by the strongest and eased by a square root so that minor flows still count. */
export function flowPairs(ids: ReadonlySet<string>, flow: ReadonlyMap<string, number> | undefined): FlowPair[] {
  if (!flow) return [];
  const pairs: FlowPair[] = [];
  for (const [key, weight] of flow) {
    const [user, used] = key.split('\u0000');
    if (user !== used && weight > 0 && ids.has(user) && ids.has(used)) pairs.push({ user, used, weight });
  }
  const strongest = Math.max(1e-9, ...pairs.map((pair) => pair.weight));
  return pairs.map((pair) => ({ ...pair, weight: Math.sqrt(pair.weight / strongest) }));
}

export const alongAxis = (x: number, y: number): number => x * AXIS.x + y * AXIS.y;

/**
 * One round of the reading direction: a user that stands ahead of what it uses, along the axis, is moved back and the
 * used one forward, as much as `strength` of what is missing. Only the order along the axis is touched: it never
 * pulls systems together, and overlaps are left to the packing.
 */
export function alignFlow(position: Float64Array, index: ReadonlyMap<string, number>, sizes: readonly number[], pairs: readonly FlowPair[], strength: number): void {
  for (const { user, used, weight } of pairs) {
    const a = index.get(user);
    const b = index.get(used);
    if (a === undefined || b === undefined) continue;
    const ahead = alongAxis(position[b * 3] - position[a * 3], position[b * 3 + 1] - position[a * 3 + 1]);
    const wanted = (sizes[a] + sizes[b]) * SPACING;
    if (ahead >= wanted) continue;
    const move = (wanted - ahead) * 0.5 * strength * weight;
    position[a * 3] -= AXIS.x * move;
    position[a * 3 + 1] -= AXIS.y * move;
    position[b * 3] += AXIS.x * move;
    position[b * 3 + 1] += AXIS.y * move;
  }
}

/** How well the uses go along the axis: each one counts its weight, from -1 (all backwards) to +1 (all forwards). */
export function flowScore(centers: ReadonlyMap<string, Point>, radii: ReadonlyMap<string, number>, pairs: readonly FlowPair[]): number {
  let score = 0;
  for (const { user, used, weight } of pairs) {
    const from = centers.get(user);
    const to = centers.get(used);
    if (!from || !to) continue;
    const reach = (radii.get(user) ?? 0) + (radii.get(used) ?? 0) || 1;
    score += weight * Math.max(-1, Math.min(1, alongAxis(to.x - from.x, to.y - from.y) / reach));
  }
  return score;
}

/** From -1 (a column) to 1 (a row): how much more the arrangement spreads across than up and down. */
function wideness(centers: ReadonlyMap<string, Point>): number {
  let across = 0;
  let up = 0;
  for (const { x, y } of centers.values()) {
    across += x * x;
    up += y * y;
  }
  return across + up === 0 ? 0 : (across - up) / (across + up);
}

const turned = (point: Point, angle: number, mirror: boolean): Point => {
  const x = mirror ? -point.x : point.x;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: x * cos - point.y * sin, y: x * sin + point.y * cos, z: point.z };
};

/**
 * The arrangement turned about the vertical axis, and mirrored if that helps, so that the uses go the way of the
 * reading as much as possible. Turning does not change the arrangement, only which way it faces: it never costs room.
 * With `keepShape` only the turns that keep its outline (half way round, mirrors) are tried.
 */
export function faceFlow(centers: ReadonlyMap<string, Point>, radii: ReadonlyMap<string, number>, pairs: readonly FlowPair[], keepShape = false): Map<string, Point> {
  if (pairs.length === 0 || centers.size < 2) return new Map(centers);
  const total = pairs.reduce((sum, pair) => sum + pair.weight, 0) || 1;
  const merit = (candidate: ReadonlyMap<string, Point>): number => flowScore(candidate, radii, pairs) / total + WIDE_BONUS * wideness(candidate);
  let best = { angle: 0, mirror: false, score: merit(centers) };
  for (const mirror of [false, true]) {
    for (let step = 0; step < TURN_STEPS; step++) {
      // an arrangement shaped like the screen may only be mirrored or turned half way round
      if (keepShape && step !== 0 && step !== TURN_STEPS / 2) continue;
      const angle = (2 * Math.PI * step) / TURN_STEPS;
      const candidate = new Map([...centers].map(([id, point]) => [id, turned(point, angle, mirror)] as const));
      const score = merit(candidate);
      if (score > best.score + 1e-9) best = { angle, mirror, score };
    }
  }
  return new Map([...centers].map(([id, point]) => [id, turned(point, best.angle, best.mirror)] as const));
}

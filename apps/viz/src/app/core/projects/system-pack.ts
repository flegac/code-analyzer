import type { Point } from '../cluster/cluster-bounds';
import { type FlowPair, alignFlow, faceFlow, flowPairs } from './flow';
import { type Disc, fibonacciSphere, layoutOnSphere } from './system-layout';

export interface Packed {
  /** Where each sphere stands, around the origin. */
  centers: Map<string, Point>;
  /** Radius of the sphere around the origin holding all of them (and the sun). */
  radius: number;
  /** All the centres lie in one plane, the one facing the default camera (z = 0). */
  planar: boolean;
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const ROUNDS = 100;
/** Share of its size the arrangement loses at the start of a round, fading to nothing. */
const SQUEEZE = 0.04;
/** Rounds of parting overlapping spheres after each squeeze. */
const PASSES = 5;
const SETTLING = 160;
/** How far apart the starts spread the spheres, in sphere sizes: also the angle they turn by. */
const SPREADS = [1.8, 1.4, 2.4];
const MULTI_START_UP_TO = 40;
const MAX_WIDENINGS = 24;
const MAX_BOX_WIDENINGS = 200;
/** A flat arrangement is chosen over a spatial one when it is at most this much bigger. */
const PLANAR_TOLERANCE = 1.25;
/** Spheres past this number are packed in fewer rounds, the cost being the square of their number. */
const CROWD = 150;
const FLAT_FROM = 4;
const SPATIAL_UP_TO = 60;
/** Share of the missing distance along the reading direction made up at each round: tried from the strongest, until the arrangement stays compact. */
const FLOW_STRENGTHS = [0.3, 0.12] as const;
/** How much bigger than the arrangement without flow the one with flow may be: past that it is stretched out too much. */
const FLOW_GROWTH = 1.08;
const FLOW_ROUNDS = 40;
/** From this width over height the clusters are held in a box of that shape; below it a round arrangement is as good. */
const MIN_BOXED_ASPECT = 1.15;

/**
 * Packs spheres around a sun (a fixed sphere of radius `sun` at the origin, none when 0) as tightly as it can: they are
 * set on a spiral, squeezed towards the centre while overlapping ones are pushed apart, and those that use one another
 * (`weights`, by pair) are drawn together. The centres are put in one plane whenever that costs at most a few percent
 * of the room, which is easier to read and nearly as compact; `flat` asks for the plane whatever it costs. `flow`
 * says who uses whom (by `directedKey`): the uses are made to go to the right and down, as far as the packing allows,
 * and the arrangement is turned to face that way. Always the same result for the same input.
 */
export function packSpheres(
  discs: readonly Disc[],
  weights: ReadonlyMap<string, number>,
  gap: number,
  sun = 0,
  flat = false,
  flow?: ReadonlyMap<string, number>,
  aspect = 1,
): Packed {
  const pairs = flowPairs(new Set(discs.map((disc) => disc.id)), flow);
  const plain = packTight(discs, weights, gap, sun, flat, pairs, 0, aspect);
  if (pairs.length === 0) return plain;
  const radii = new Map(discs.map((disc) => [disc.id, disc.radius] as const));
  // the flow is a secondary wish: it is given up for a weaker one when it would stretch the arrangement
  const flowing = FLOW_STRENGTHS.map((strength) => () => packTight(discs, weights, gap, sun, flat, pairs, strength, aspect));
  for (const attempt of flowing) {
    const packed = attempt();
    if (packed.radius <= plain.radius * FLOW_GROWTH) return { ...packed, centers: faceFlow(packed.centers, radii, pairs, aspect > 1.2) };
  }
  return { ...plain, centers: faceFlow(plain.centers, radii, pairs, aspect > 1.2) };
}

function packTight(discs: readonly Disc[], weights: ReadonlyMap<string, number>, gap: number, sun: number, flat: boolean, pairs: readonly FlowPair[], strength: number, aspect: number): Packed {
  if (discs.length === 0) return { centers: new Map(), radius: sun, planar: true };
  if (discs.length === 1) {
    const [only] = discs;
    const offset = sun > 0 ? sun + only.radius + gap : 0;
    return { centers: new Map([[only.id, { x: offset, y: 0, z: 0 }]]), radius: Math.max(sun, offset + only.radius), planar: true };
  }

  // a few starts from different spreads, the tightest kept: a crowd is too dear to try more than once
  const starts = discs.length <= MULTI_START_UP_TO ? SPREADS : SPREADS.slice(0, 1);
  const tightest = (inPlane: boolean) => starts.map((spread) => pack(discs, weights, gap, sun, inPlane, spread, pairs, strength, aspect)).reduce((a, b) => (b.radius < a.radius ? b : a));
  if (flat) return tightest(true);

  // the spheres on a shell are the other way to hold them, never worse for a few big ones around a big sun: the better wins
  const shell = onShell(discs, weights, gap, sun);
  const spatial = discs.length < FLAT_FROM ? null : tightest(false);
  const compact = spatial && spatial.radius < shell.radius ? spatial : shell;
  if (discs.length > SPATIAL_UP_TO) return compact;
  const planar = tightest(true);
  return planar.radius <= compact.radius * PLANAR_TOLERANCE ? planar : compact;
}

/** The spheres on a shell around the sun, as `layoutOnSphere` has them. */
function onShell(discs: readonly Disc[], weights: ReadonlyMap<string, number>, gap: number, sun: number): Packed {
  const widest = Math.max(...discs.map((disc) => disc.radius));
  const shell = layoutOnSphere(discs, weights, gap, sun > 0 ? sun + widest + gap : 0);
  return { centers: shell.centers, radius: Math.max(sun, shell.radius + widest), planar: false };
}

const pairKeyOf = (a: string, b: string): string => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

function pack(discs: readonly Disc[], weights: ReadonlyMap<string, number>, gap: number, sun: number, flat: boolean, spreadFactor: number, flow: readonly FlowPair[], strength: number, aspect: number): Packed {
  // in a plane, the arrangement is held in a box shaped like the screen while it is squeezed
  const boxed = flat && aspect >= MIN_BOXED_ASPECT;
  const count = discs.length;
  const half = gap / 2;
  const sizes = discs.map((disc) => disc.radius + half);
  const sunSize = sun > 0 ? sun + half : 0;
  const strongest = Math.max(1, ...weights.values());
  const pull = discs.map((a, i) => discs.map((b, j) => (i === j ? 0 : (weights.get(pairKeyOf(a.id, b.id)) ?? 0) / strongest)));

  const index = new Map(discs.map((disc, at) => [disc.id, at] as const));
  const position = new Float64Array(count * 3);
  const order = discs.map((_, index) => index).sort((a, b) => discs[b].radius - discs[a].radius || discs[a].id.localeCompare(discs[b].id));
  const mean = sizes.reduce((sum, size) => sum + size, 0) / count;
  const directions = fibonacciSphere(count);
  // each start turns the spiral a little, so that it settles somewhere else
  const phase = spreadFactor;
  order.forEach((disc, rank) => {
    if (flat) {
      const spread = sunSize + mean * spreadFactor * 0.95 * Math.sqrt(rank + 1);
      position[disc * 3] = spread * Math.cos(rank * GOLDEN + phase);
      position[disc * 3 + 1] = spread * Math.sin(rank * GOLDEN + phase);
    } else {
      const spread = sunSize + mean * spreadFactor * Math.cbrt(rank + 1);
      position[disc * 3] = spread * directions[rank].x;
      position[disc * 3 + 1] = spread * directions[rank].y;
      position[disc * 3 + 2] = spread * directions[rank].z;
    }
  });

  let halfWidth = boxed ? Math.max(...discs.map((_, i) => Math.abs(position[i * 3]) + sizes[i]), ...discs.map((_, i) => (Math.abs(position[i * 3 + 1]) + sizes[i]) * aspect)) : 0;
  /** Parts the overlapping spheres; the walls of the box, when there is one, hold them in. */
  const relax = (attract: boolean): void => {
    separate(position, sizes, sunSize, flat, 1, pull, attract);
    if (boxed) keepInBox(position, sizes, halfWidth, halfWidth / aspect);
  };
  // compress: shrink the whole arrangement a little, then let the spheres part again, so that they end up touching
  const rounds = count > CROWD ? Math.max(30, Math.round(ROUNDS * (CROWD / count) ** 2)) : ROUNDS;
  for (let round = 0; round < rounds; round++) {
    const squeeze = SQUEEZE * (1 - round / rounds);
    if (boxed) halfWidth *= 1 - squeeze;
    else for (let i = 0; i < count * 3; i++) position[i] *= 1 - squeeze;
    alignFlow(position, index, sizes, flow, strength);
    for (let pass = 0; pass < PASSES; pass++) relax(pass === 0);
  }
  // the uses that still go against the reading are turned round, then the overlaps they made are parted
  for (let round = 0; flow.length > 0 && strength > 0 && round < FLOW_ROUNDS; round++) {
    alignFlow(position, index, sizes, flow, strength);
    for (let pass = 0; pass < 3; pass++) relax(false);
  }
  // settle: part what still overlaps, and only if that is not enough make room
  const tolerance = 1e-3 * mean;
  for (let round = 0; round < SETTLING; round++) {
    relax(false);
    if (round % 5 === 4 && overlap(position, sizes, sunSize) <= tolerance) break;
  }
  // a box that is too small is made bigger until everything fits
  for (let widening = 0; widening < (boxed ? MAX_BOX_WIDENINGS : MAX_WIDENINGS) && overlap(position, sizes, sunSize) > tolerance; widening++) {
    if (boxed) halfWidth *= 1.03;
    else for (let i = 0; i < count * 3; i++) position[i] *= 1.01;
    for (let round = 0; round < 12; round++) relax(false);
  }

  // without a sun to stand on the origin, the arrangement is moved to the middle of the sphere that holds it
  const middle = sun > 0 ? { x: 0, y: 0, z: 0 } : boxed ? boxMiddle(position, sizes) : enclosingMiddle(position, discs, flat);
  const centers = new Map<string, Point>();
  let radius = sun;
  discs.forEach((disc, index) => {
    const point = { x: position[index * 3] - middle.x, y: position[index * 3 + 1] - middle.y, z: flat ? 0 : position[index * 3 + 2] - middle.z };
    centers.set(disc.id, point);
    radius = Math.max(radius, Math.hypot(point.x, point.y, point.z) + disc.radius);
  });
  return { centers, radius, planar: flat };
}

/** One round: overlapping spheres are pushed apart (by `strength` of the overlap), related ones that touch no one are drawn together. */
function separate(
  position: Float64Array,
  sizes: readonly number[],
  sunSize: number,
  flat: boolean,
  strength: number,
  pull: readonly (readonly number[])[],
  attract: boolean,
): void {
  const count = sizes.length;
  for (let i = 0; i < count; i++) {
    const norm = Math.hypot(position[i * 3], position[i * 3 + 1], position[i * 3 + 2]);
    const wanted = sizes[i] + sunSize;
    if (sunSize > 0 && norm < wanted) {
      const [dx, dy, dz] = norm > 1e-9 ? [position[i * 3] / norm, position[i * 3 + 1] / norm, position[i * 3 + 2] / norm] : [1, 0, 0];
      const push = (wanted - norm) * strength;
      position[i * 3] += dx * push;
      position[i * 3 + 1] += dy * push;
      position[i * 3 + 2] += dz * push;
    }
    for (let j = i + 1; j < count; j++) {
      let dx = position[j * 3] - position[i * 3];
      let dy = position[j * 3 + 1] - position[i * 3 + 1];
      let dz = position[j * 3 + 2] - position[i * 3 + 2];
      let distance = Math.hypot(dx, dy, dz);
      if (distance < 1e-9) {
        // exactly on one another: part them along a direction fixed by their numbers
        dx = 1;
        dy = 0;
        dz = (i + j) % 2 === 0 ? 0.01 : -0.01;
        distance = Math.hypot(dx, dy, dz);
      }
      const wantedDistance = sizes[i] + sizes[j];
      let move = 0;
      // positive parts them, negative draws them together
      if (distance < wantedDistance) move = ((wantedDistance - distance) / 2) * strength;
      else if (attract && pull[i][j] > 0) move = -((distance - wantedDistance) / 2) * pull[i][j] * 0.06;
      if (move === 0) continue;
      const ux = dx / distance;
      const uy = dy / distance;
      const uz = dz / distance;
      position[i * 3] -= ux * move;
      position[i * 3 + 1] -= uy * move;
      position[i * 3 + 2] -= uz * move;
      position[j * 3] += ux * move;
      position[j * 3 + 1] += uy * move;
      position[j * 3 + 2] += uz * move;
    }
    if (flat) position[i * 3 + 2] = 0;
  }
}

/** Moves every sphere back inside a box centred on the origin. */
function keepInBox(position: Float64Array, sizes: readonly number[], halfWidth: number, halfHeight: number): void {
  for (let i = 0; i < sizes.length; i++) {
    const reachX = Math.max(0, halfWidth - sizes[i]);
    const reachY = Math.max(0, halfHeight - sizes[i]);
    position[i * 3] = Math.max(-reachX, Math.min(reachX, position[i * 3]));
    position[i * 3 + 1] = Math.max(-reachY, Math.min(reachY, position[i * 3 + 1]));
  }
}

/** How much the worst pair, or a sphere and the sun, overlaps. */
function overlap(position: Float64Array, sizes: readonly number[], sunSize: number): number {
  let worst = 0;
  for (let i = 0; i < sizes.length; i++) {
    worst = Math.max(worst, sizes[i] + sunSize - Math.hypot(position[i * 3], position[i * 3 + 1], position[i * 3 + 2]));
    for (let j = i + 1; j < sizes.length; j++) {
      const distance = Math.hypot(position[j * 3] - position[i * 3], position[j * 3 + 1] - position[i * 3 + 1], position[j * 3 + 2] - position[i * 3 + 2]);
      worst = Math.max(worst, sizes[i] + sizes[j] - distance);
    }
  }
  return sunSize > 0 || sizes.length > 1 ? worst : 0;
}

/** The middle of the box holding all the spheres, in the plane. */
function boxMiddle(position: Float64Array, sizes: readonly number[]): Point {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  sizes.forEach((size, i) => {
    x0 = Math.min(x0, position[i * 3] - size);
    x1 = Math.max(x1, position[i * 3] + size);
    y0 = Math.min(y0, position[i * 3 + 1] - size);
    y1 = Math.max(y1, position[i * 3 + 1] + size);
  });
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: 0 };
}

/** The middle of a sphere holding all the spheres, found by moving towards the farthest one with smaller and smaller steps. */
function enclosingMiddle(position: Float64Array, discs: readonly Disc[], flat: boolean): Point {
  const middle = { x: 0, y: 0, z: 0 };
  for (let step = 1; step <= 80; step++) {
    let farthest = 0;
    let reach = -1;
    discs.forEach((disc, index) => {
      const far = Math.hypot(position[index * 3] - middle.x, position[index * 3 + 1] - middle.y, position[index * 3 + 2] - middle.z) + disc.radius;
      if (far > reach) {
        reach = far;
        farthest = index;
      }
    });
    middle.x += (position[farthest * 3] - middle.x) / (step + 1);
    middle.y += (position[farthest * 3 + 1] - middle.y) / (step + 1);
    middle.z += flat ? 0 : (position[farthest * 3 + 2] - middle.z) / (step + 1);
  }
  return middle;
}

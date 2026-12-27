import * as THREE from 'three';
import type { GraphNode } from '../../graph/model/graph-node';
import { crossesBox } from '../../layout/clusters/operations/segment-box';
import { ORTHO_STUB } from './link-orthogonal';
import { roundCorners, shortestWay } from './link-detour';
import { type CurveStyle, DEFAULT_CURVE, type ScreenAxes, leftOf, linkCurve } from './link-span';
import { areaOnScreen, leavesArea } from './link-areas';
import { type Box, DETOUR_ROOM, MAX_ROUTED, OUTSIDE_COST, type RoutedEnds, point } from './link-routing-model';

/** Bends the links aside to go round the cards in their way. */

/** Pieces a curve is cut into to tell what it crosses. */
const STEPS = 16;

/** Bends tried on each side before giving up on a clear way. */
const TRIES = 8;

/** Room between the lanes of a ribbon of links, in node radii, and how many lanes apart links may be and still make one. */
/**
 * What a bend costs, as many cards crossed, by the square of how far it strays from the straight way as a share of the
 * length of the link: a small bend round a card costs next to nothing, a wide one much (a fifth of the length is worth
 * a card, a third a cluster): a link goes about straight to its target, it does not sweep round in an arc.
 */
const BEND_COST = 20;

/** A cluster frame in the way costs more than a card: the links keep out of the clusters they do not belong to, if they can at little cost. */
const FRAME_COST = 2;

/**
 * The ways round what is in their way of the links routed (see `routeBends`), worked out until `deadline` (a time of
 * `performance.now`): the links not looked at by then are `pending`, for a later go. `only`: the ways alone are
 * wanted, not the bends.
 */
export interface Detours {
  ways: (THREE.Vector3[] | null)[];
  deadline: number;
  pending: number[];
  only?: boolean;
}

/** How wide the turns of a way round what is in its way are at most, in stubs. */
const DETOUR_RADIUS = 3;

/** Room between links joining the same two tables, in node radii. */
const BUNDLE_GAP = 2.5;

/**
 * Whether a link `depth` deep across the screen passes as deep as `box`, within `margin`: only then may it cross it.
 * A graph laid out in space has its cards and clusters at all depths, many of them before or behind a link where the
 * screen shows them on its way; a flat one has them all at one depth, every one in the way.
 */
export function asDeep(box: { depth?: number; deep?: number }, depth: number, margin: number): boolean {
  return box.depth === undefined || Math.abs(depth - box.depth) <= (box.deep ?? 0) + margin;
}

/** The cards in cells of a grid, to find quickly those a piece of a curve may cross. */
export class Grid {
  private readonly cells = new Map<string, Box[]>();

  constructor(
    readonly boxes: readonly Box[],
    private readonly cell: number,
  ) {
    for (const box of boxes) this.cover(box.x - box.halfWidth, box.y - box.halfHeight, box.x + box.halfWidth, box.y + box.halfHeight, (key) => this.cells.set(key, [...(this.cells.get(key) ?? []), box]));
  }

  private cover(left: number, bottom: number, right: number, top: number, visit: (key: string) => void): void {
    const [x0, x1, y0, y1] = [Math.floor(left / this.cell), Math.floor(right / this.cell), Math.floor(bottom / this.cell), Math.floor(top / this.cell)];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) visit(`${x},${y}`);
  }

  /** The cards near the piece from (`ax`, `ay`) to (`bx`, `by`). */
  near(ax: number, ay: number, bx: number, by: number, into: Set<Box>): void {
    this.cover(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), (key) => {
      for (const box of this.cells.get(key) ?? []) into.add(box);
    });
  }
}

const curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());

/**
 * How far aside each link is to be bent (see `linkCurve`), as little as it can be: not at all when nothing is in its
 * way. The links joining the same two tables fan out, side by side; a link crossing a card that is none of its ends is
 * bent, one way or the other, by the least amount that clears every card, or failing that the most cards. The cards
 * are `obstacles`, seen along `axes`; `unit` is the radius of a node. `style` bounds the bends (`detour`), the room
 * kept around the cards (`clearance`) and, with `twists`, lets a link still in the way bend in an S too: its S into
 * `twists` when given.
 */
export function routeBends(
  links: readonly RoutedEnds[],
  obstacles: readonly GraphNode[],
  axes: ScreenAxes,
  unit: number,
  style: CurveStyle = DEFAULT_CURVE,
  twists?: Float64Array,
  detours?: Detours,
): Float64Array {
  const bends = new Float64Array(links.length);
  if (links.length === 0 || links.length > MAX_ROUTED) return bends;

  // the links between the same two tables, either way, side by side around the straight way
  const bundles = new Map<string, number[]>();
  links.forEach(({ source, target }, index) => {
    if (source === target) return;
    const key = source.id < target.id ? `${source.id}\u0000${target.id}` : `${target.id}\u0000${source.id}`;
    bundles.set(key, [...(bundles.get(key) ?? []), index]);
  });
  const base = new Float64Array(links.length);
  for (const members of bundles.values()) {
    if (members.length < 2) continue;
    members.forEach((index, rank) => {
      // the left of a link going the other way is the right of this one
      const flip = links[index].source.id < links[index].target.id ? 1 : -1;
      base[index] = flip * (rank - (members.length - 1) / 2) * BUNDLE_GAP * unit;
    });
  }

  const boxes: Box[] = [];
  const forward = new THREE.Vector3().crossVectors(axes.right, axes.up).normalize();
  for (const node of obstacles) {
    const extent = node.meshes?.cardExtent?.();
    if (!extent || !Number.isFinite(node.x + node.y + node.z)) continue;
    point.set(node.x, node.y, node.z);
    // a card or a cluster reaches as far across the screen as it does along it (a sphere, a card turned to face the camera)
    const [halfWidth, halfHeight] = [extent.width / 2, extent.height / 2];
    boxes.push({ node, x: point.dot(axes.right), y: point.dot(axes.up), halfWidth, halfHeight, depth: point.dot(forward), deep: Math.max(halfWidth, halfHeight) });
  }
  if (boxes.length === 0) return base;
  const depths = new Float64Array(STEPS + 1);
  const sides = boxes.map((box) => 2 * Math.max(box.halfWidth, box.halfHeight)).sort((a, b) => a - b);
  const grid = new Grid(boxes, Math.max(sides[Math.floor(sides.length / 2)] * 2, 4 * unit));
  const margin = style.clearance * unit;
  const near = new Set<Box>();
  const xs = new Float64Array(STEPS + 1);
  const ys = new Float64Array(STEPS + 1);

  // the cards a link joins: it must not run back over them either, its ends on their borders aside
  const own = new Map(boxes.map((box) => [box.node, box] as const));
  const inset = -0.05 * unit;
  /** A frame holds the cards of its cluster: a link with an end inside it is not crossing it. */
  const shelters = (box: Box, node: GraphNode): boolean => {
    if (box.node.meshes?.isFrame !== true) return false;
    if (!Number.isFinite(node.x + node.y + node.z)) return false;
    point.set(node.x, node.y, node.z);
    return Math.abs(point.dot(axes.right) - box.x) < box.halfWidth && Math.abs(point.dot(axes.up) - box.y) < box.halfHeight;
  };

  /** The cards the link crosses, bent by `bend`: any other card, or back over its own. */
  const crossings = (link: RoutedEnds, bend: number, twist = 0): number => {
    linkCurve(link.source, link.target, axes, unit, curve, true, bend, twist, style, link.route?.slots);
    for (let step = 0; step <= STEPS; step++) {
      curve.getPoint(step / STEPS, point);
      xs[step] = point.dot(axes.right);
      ys[step] = point.dot(axes.up);
      depths[step] = point.dot(forward);
    }
    const crossed = new Set<Box>();
    for (const end of [link.source, link.target]) {
      const box = own.get(end);
      if (!box) continue;
      // the inner part of the curve only: its ends lie on the borders
      for (let step = 1; step < STEPS - 1 && !crossed.has(box); step++) if (crossesBox(xs[step], ys[step], xs[step + 1], ys[step + 1], box, inset)) crossed.add(box);
    }
    for (let step = 0; step < STEPS; step++) {
      near.clear();
      grid.near(xs[step] - margin, ys[step] - margin, xs[step + 1] + margin, ys[step + 1] + margin, near);
      for (const box of near) {
        if (box.node === link.source || box.node === link.target || crossed.has(box) || shelters(box, link.source) || shelters(box, link.target)) continue;
        if (!asDeep(box, (depths[step] + depths[step + 1]) / 2, margin)) continue;
        if (crossesBox(xs[step], ys[step], xs[step + 1], ys[step + 1], box, margin)) crossed.add(box);
      }
    }
    // a link inside one box never leaves it: as bad as crossing several cards
    const outside = link.box ? leavesArea(Array.from({ length: STEPS + 1 }, (_, at) => ({ x: xs[at], y: ys[at] })), areaOnScreen(link.box, link.source.z, axes)) : false;
    return [...crossed].reduce((sum, box) => sum + (box.node.meshes?.isFrame === true ? FRAME_COST : 1), 0) + (outside ? OUTSIDE_COST : 0);
  };

  /**
   * The way of `link` round what is in its way, in the scene (see `shortestWay`): its corners rounded, as deep at each
   * point as its ends are, from the one to the other. `curve` is its straight curve, `chord` its length on the screen.
   * Null when there is no way round.
   */
  const detourOf = (link: RoutedEnds, straightCurve: THREE.CubicBezierCurve3, length: number): THREE.Vector3[] | null => {
    const { v0, v1, v2, v3 } = straightCurve;
    const screen = (at: THREE.Vector3) => ({ x: at.dot(axes.right), y: at.dot(axes.up) });
    const [from, to] = [screen(v0), screen(v3)];
    // out of a card across its side, as the curve would; any way out of a plain node
    const wayOut = (node: GraphNode, end: THREE.Vector3, handle: THREE.Vector3) => {
      if (!((node.meshes?.cardExtent?.()?.width ?? 0) > 0)) return null;
      const [dx, dy] = [handle.dot(axes.right) - end.dot(axes.right), handle.dot(axes.up) - end.dot(axes.up)];
      const size = Math.hypot(dx, dy);
      return size > 1e-9 ? { x: dx / size, y: dy / size } : null;
    };
    // what may be in its way: the cards and clusters near it, as deep as it is, but its own and those holding its ends
    const [d0, d3] = [v0.dot(forward), v3.dot(forward)];
    const reach = Math.max(DETOUR_ROOM * 2 * unit, 0.5 * length);
    near.clear();
    grid.near(Math.min(from.x, to.x) - reach, Math.min(from.y, to.y) - reach, Math.max(from.x, to.x) + reach, Math.max(from.y, to.y) + reach, near);
    const blockers = [...near].filter((box) => box.node !== link.source && box.node !== link.target && !shelters(box, link.source) && !shelters(box, link.target) && asDeep(box, (d0 + d3) / 2, margin + Math.abs(d0 - d3) / 2));
    const stub = ORTHO_STUB * unit;
    const corners = shortestWay(from, to, blockers, margin + stub / 2, stub, wayOut(link.source, v0, v1), wayOut(link.target, v3, v2));
    if (!corners) return null;
    // (its turns cut the corners by no more than the room kept round them, beyond the clearance)
    const way = roundCorners(corners, DETOUR_RADIUS * stub, stub / 2);
    // into the scene, as deep at each point as the way has come from one end to the other
    const total = way.slice(1).reduce((sum, at, step) => sum + Math.hypot(at.x - way[step].x, at.y - way[step].y), 0);
    let along = 0;
    return way.map((at, step) => {
      if (step > 0) along += Math.hypot(at.x - way[step - 1].x, at.y - way[step - 1].y);
      const depth = total > 1e-9 ? d0 + ((d3 - d0) * along) / total : d0;
      return new THREE.Vector3().copy(axes.right).multiplyScalar(at.x).addScaledVector(axes.up, at.y).addScaledVector(forward, depth);
    });
  };

  links.forEach((link, index) => {
    bends[index] = base[index];
    if (detours) detours.ways[index] = null;
    if (link.source === link.target || style.detour <= 0) return;
    // the time for the ways round is up: this one waits for the next go, bent meanwhile
    if (detours && performance.now() > detours.deadline) {
      detours.pending.push(index);
      if (detours.only) return;
    }
    const first = crossings(link, base[index]);
    if (first === 0) return;
    // a step the size of a card, or less on a short link
    linkCurve(link.source, link.target, axes, unit, curve, true, 0, 0, style, link.route?.slots);
    // how long the link is on the screen, where it bends: a link running deep into the view is short there, and bends little
    const chord = Math.hypot(curve.v3.dot(axes.right) - curve.v0.dot(axes.right), curve.v3.dot(axes.up) - curve.v0.dot(axes.up));
    // something in its way: the shortest way round it, as a path finder finds it, turning only where it must
    if (detours && detours.pending[detours.pending.length - 1] !== index) {
      const way = detourOf(link, curve, chord);
      if (way) {
        detours.ways[index] = way;
        return;
      }
    }
    if (detours?.only) return;
    const step = Math.max(2 * unit, Math.min(sides[Math.floor(sides.length / 2)] * 0.75, chord / (2 * TRIES)));
    const most = Math.max(step, style.detour * chord);
    // a frame in the way may need more room than the generic search: try bends just past its far border
    const frameBends: number[] = [];
    if (chord > 1e-9) {
      const straightWay = new THREE.Vector3().subVectors(curve.v3, curve.v0).divideScalar(chord);
      const acrossWay = leftOf(straightWay, axes, new THREE.Vector3());
      // as deep as the link where it would cross the frame: about the middle of the depths of its ends
      const middle = (curve.v0.dot(forward) + curve.v3.dot(forward)) / 2;
      for (const box of boxes) {
        if (box.node.meshes?.isFrame !== true || shelters(box, link.source) || shelters(box, link.target)) continue;
        if (!asDeep(box, middle, margin + Math.abs(curve.v0.dot(forward) - curve.v3.dot(forward)) / 2)) continue;
        const fromStart = [box.x - curve.v0.dot(axes.right), box.y - curve.v0.dot(axes.up)];
        const aside = fromStart[0] * acrossWay.x + fromStart[1] * acrossWay.y;
        const half = Math.abs(box.halfWidth * acrossWay.x) + Math.abs(box.halfHeight * acrossWay.y);
        // the middle of a cubic moves by three quarters of the bend
        frameBends.push(-Math.sign(aside || 1) * (Math.abs(aside) + half + margin) * 0.75);
        if (frameBends.length >= 8) break;
      }
    }
    // what a way costs: what it crosses, and how far it strays from going straight, as a share of its length: a link
    // goes about straight to its target, and bends far only to clear what is in its way
    const cost = (crossed: number, bend: number, twist: number): number => crossed + BEND_COST * ((Math.abs(bend - base[index]) + Math.abs(twist)) / Math.max(chord, 1e-9)) ** 2;
    let best = { bend: base[index], twist: 0, crossed: first, cost: first };
    const consider = (bend: number, twist = 0): void => {
      const crossed = crossings(link, bend, twist);
      const value = cost(crossed, bend, twist);
      if (value < best.cost) best = { bend, twist, crossed, cost: value };
    };
    for (let tried = 1; tried <= TRIES && tried * step <= most + 1e-9 && best.crossed > 0; tried++) {
      for (const sign of [1, -1]) consider(base[index] + sign * tried * step);
    }
    // past the far border of a frame in the way, never further than a link may stray
    for (const extra of frameBends) if (best.crossed > 0 && Math.abs(extra) <= most + 1e-9) consider(base[index] + extra);
    // still in the way: an S, around the bend found, may pass where an arc cannot
    if (style.twists && best.crossed > 0) {
      for (const around of new Set([best.bend, base[index]]))
        for (let tried = 1; tried <= TRIES && tried * step <= most + 1e-9 && best.crossed > 0; tried++) {
          for (const sign of [1, -1]) consider(around, sign * tried * step * 0.5);
        }
    }
    bends[index] = best.bend;
    if (twists) twists[index] = best.twist;
  });
  return bends;
}

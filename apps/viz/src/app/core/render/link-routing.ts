import * as THREE from 'three';

import type { GraphNode } from '../graph/graph-node';
import { crossesBox } from '../cluster/segment-box';
import { type CurveStyle, DEFAULT_CURVE, type ScreenAxes, linkCurve } from './link-span';

export { crossesBox };

/** How far aside a link is bent, and in an S, each eased towards where the last routing wants it. */
export interface Route {
  bend: number;
  target: number;
  twist?: number;
  twistTarget?: number;
}

export interface RoutedEnds {
  source: GraphNode;
  target: GraphNode;
}

/** Beyond this many links routing costs too much: they are drawn as straight as they can be, overlaps and all. */
export const MAX_ROUTED = 4000;
/** Pieces a curve is cut into to tell what it crosses. */
const STEPS = 16;
/** Bends tried on each side before giving up on a clear way. */
const TRIES = 8;
/** Room between links joining the same two tables, in node radii. */
const BUNDLE_GAP = 2.5;

/** A card as the screen shows it: a rectangle along the axes of the screen. */
interface Box {
  node: GraphNode;
  x: number;
  y: number;
  halfWidth: number;
  halfHeight: number;
}

/** The cards in cells of a grid, to find quickly those a piece of a curve may cross. */
class Grid {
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
const point = new THREE.Vector3();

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
  for (const node of obstacles) {
    const extent = node.meshes?.cardExtent?.();
    if (!extent || !Number.isFinite(node.x + node.y + node.z)) continue;
    point.set(node.x, node.y, node.z);
    boxes.push({ node, x: point.dot(axes.right), y: point.dot(axes.up), halfWidth: extent.width / 2, halfHeight: extent.height / 2 });
  }
  if (boxes.length === 0) return base;
  const sides = boxes.map((box) => 2 * Math.max(box.halfWidth, box.halfHeight)).sort((a, b) => a - b);
  const grid = new Grid(boxes, Math.max(sides[Math.floor(sides.length / 2)] * 2, 4 * unit));
  const margin = style.clearance * unit;
  const near = new Set<Box>();
  const xs = new Float64Array(STEPS + 1);
  const ys = new Float64Array(STEPS + 1);

  // the cards a link joins: it must not run back over them either, its ends on their borders aside
  const own = new Map(boxes.map((box) => [box.node, box] as const));
  const inset = -0.05 * unit;

  /** The cards the link crosses, bent by `bend`: any other card, or back over its own. */
  const crossings = (link: RoutedEnds, bend: number, twist = 0): number => {
    linkCurve(link.source, link.target, axes, unit, curve, true, bend, twist, style);
    for (let step = 0; step <= STEPS; step++) {
      curve.getPoint(step / STEPS, point);
      xs[step] = point.dot(axes.right);
      ys[step] = point.dot(axes.up);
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
        if (box.node === link.source || box.node === link.target || crossed.has(box)) continue;
        if (crossesBox(xs[step], ys[step], xs[step + 1], ys[step + 1], box, margin)) crossed.add(box);
      }
    }
    return crossed.size;
  };

  links.forEach((link, index) => {
    bends[index] = base[index];
    if (link.source === link.target || style.detour <= 0) return;
    const first = crossings(link, base[index]);
    if (first === 0) return;
    // a step the size of a card, or less on a short link
    linkCurve(link.source, link.target, axes, unit, curve, true, 0, 0, style);
    const chord = curve.v0.distanceTo(curve.v3);
    const step = Math.max(2 * unit, Math.min(sides[Math.floor(sides.length / 2)] * 0.75, chord / (2 * TRIES)));
    const most = Math.max(step, style.detour * chord);
    let best = { bend: base[index], twist: 0, crossed: first };
    for (let tried = 1; tried <= TRIES && tried * step <= most + 1e-9; tried++) {
      for (const sign of [1, -1]) {
        const bend = base[index] + sign * tried * step;
        const crossed = crossings(link, bend);
        if (crossed < best.crossed) best = { bend, twist: 0, crossed };
        if (crossed === 0) break;
      }
      if (best.crossed === 0) break;
    }
    // still in the way: an S, around the bend found, may pass where an arc cannot
    if (style.twists && best.crossed > 0) {
      for (const around of new Set([best.bend, base[index]]))
        for (let tried = 1; tried <= TRIES && tried * step <= most + 1e-9 && best.crossed > 0; tried++) {
          for (const sign of [1, -1]) {
            const twist = sign * tried * step * 0.5;
            const crossed = crossings(link, around, twist);
            if (crossed < best.crossed) best = { bend: around, twist, crossed };
            if (crossed === 0) break;
          }
        }
    }
    bends[index] = best.bend;
    if (twists) twists[index] = best.twist;
  });
  return bends;
}

/** True when the screen axes have turned enough for the cards to stand otherwise across the links. */
export function axesMoved(a: ScreenAxes, b: ScreenAxes, tolerance = 0.9995): boolean {
  return a.right.dot(b.right) < tolerance || a.up.dot(b.up) < tolerance;
}

/** A number that changes when any of `nodes` moves or is drawn at another size. */
export function layoutSignature(nodes: readonly GraphNode[]): number {
  let sum = 0;
  nodes.forEach((node, index) => {
    const extent = node.meshes?.cardExtent?.();
    const weight = 1 + (index % 97) * 0.013;
    sum += weight * ((Number.isFinite(node.x) ? node.x : 0) * 1.31 + (Number.isFinite(node.y) ? node.y : 0) * 1.73 + (Number.isFinite(node.z) ? node.z : 0) * 2.17 + (extent ? extent.width * 0.7 + extent.height * 0.9 : 0));
  });
  return sum;
}

/** Least time between two routings while the cards move or the view turns. */
const ROUTE_EVERY_MS = 150;
/** Share of the way to its new bend a link goes each frame: it moves aside smoothly rather than jumping. */
const EASE = 0.2;

/**
 * Keeps the links out of the way of the cards: routes them again (see `routeBends`) when the cards move, change size or
 * the view turns, at most every `ROUTE_EVERY_MS`, and eases each one towards its new bend.
 */
export class LinkRouter {
  private links: readonly (RoutedEnds & { route: Route })[] = [];
  private obstacles: readonly GraphNode[] = [];
  private unit = 1;
  private style: CurveStyle = DEFAULT_CURVE;
  private signature = NaN;
  private readonly axes: ScreenAxes = { right: new THREE.Vector3(), up: new THREE.Vector3() };
  private dirty = false;
  private last = -Infinity;

  /** Replaces the links routed, around `obstacles`, curved by `style`; `unit` is the radius of a node. */
  set(links: readonly (RoutedEnds & { route: Route })[], obstacles: readonly GraphNode[], unit: number, style: CurveStyle = DEFAULT_CURVE): void {
    this.links = links;
    this.obstacles = obstacles;
    this.unit = unit;
    this.style = style;
    this.dirty = true;
  }

  update(axes: ScreenAxes, now: number): void {
    const { links } = this;
    if (links.length === 0) return;
    const signature = layoutSignature(this.obstacles);
    const changed = this.dirty || Math.abs(signature - this.signature) > 1e-6 * Math.max(1, Math.abs(signature)) || axesMoved(axes, this.axes);
    if (changed && now - this.last >= ROUTE_EVERY_MS) {
      const twists = new Float64Array(links.length);
      const bends = routeBends(links, this.obstacles, axes, this.unit, this.style, twists);
      links.forEach(({ route }, index) => {
        route.target = bends[index];
        route.twistTarget = twists[index];
      });
      this.signature = signature;
      this.axes.right.copy(axes.right);
      this.axes.up.copy(axes.up);
      this.dirty = false;
      this.last = now;
    }
    const still = 1e-3 * this.unit;
    const ease = (now: number, target: number): number => (Math.abs(target - now) < still ? target : now + (target - now) * EASE);
    for (const route of links.map((link) => link.route)) {
      route.bend = ease(route.bend, route.target);
      route.twist = ease(route.twist ?? 0, route.twistTarget ?? 0);
    }
  }
}

/** The way the references of a data model are drawn: out of a card across its side, along the horizontal and vertical lines of the screen, and into the card they reach, their corners turned as a curve. */

import * as THREE from 'three';

import type { GraphNode } from '../graph/graph-node';
import { type ScreenAxes, type SpanSide, alongSide, linkSpan, linkSpanOn, outwardAt, sideInset } from './link-span';

/**
 * Where a link meets what it joins, in the axes of the screen: the point, the side of a card it stands on, and the
 * stretch of that side it may slide along to line the two ends up.
 */
export interface Port {
  /** The point in the scene, and its coordinates along the axes of the screen. */
  at: THREE.Vector3;
  x: number;
  y: number;
  /** The way out of the card there, along the axes of the screen: ±1 on one of them, 0 on the other. */
  sx: number;
  sy: number;
  /** False for a plain node, which has no side: a link leaves and reaches it any way. */
  sided: boolean;
  /** How far the point may slide along its side, clear of the corners (equal when it may not slide). */
  low: number;
  high: number;
}

/** How a right-angled link runs between its two ports. */
export interface OrthoShape {
  /** Aligned straight, an elbow (one turn), or round a middle line (two turns). */
  kind: 'straight' | 'elbow' | 'joint' | 'route';
  /** The corners of a `route` between the two ends, as x and y in turn: the way found round what stood in the way. */
  via?: number[];
  /** How far each port slid along its side to line up with the other, in the axes of the screen. */
  slideA: number;
  slideB: number;
  /** Where the middle line of a joint runs, along the axis the link leaves its card on. */
  joint: number;
  /** How far past the two ends the middle line may run: a link that goes round a card in its way needs more room. */
  reach?: number;
  /** How far a mixed joint keeps its stub out of the card, when the view is far out. */
  stub?: number;
  /** How much further out than the stub a mixed joint runs along the card it reaches: its own lane, past those of the links it nests with. */
  depth?: number;
  /** The borders chosen to leave and reach the cards, when the natural ones crossed a card. */
  fromSide?: SpanSide;
  toSide?: SpanSide;
}

/** Room a link runs straight out of a card before it turns, in node radii: the first bend stays clear of the card. */
export const ORTHO_STUB = 2;
/** How far a corner turns as a curve, in node radii. */
export const CORNER_RADIUS = 1.6;
/** Points a right-angled link is drawn with at most: three corners, each cut as an arc of four points. */
export const MAX_ORTHO_POINTS = 32;

const outward = new THREE.Vector3();
const centre = new THREE.Vector3();

const horizontal = (port: Port): boolean => Math.abs(port.sx) > 0.5;

/** Where a link leaves its source and reaches its target, and the side of the card each point stands on. */
export function linkPorts(source: GraphNode, target: GraphNode, axes: ScreenAxes, unit: number, a: Port, b: Port): void {
  linkSpan(source, target, axes, unit, a.at, b.at);
  sideOf(a, source, axes);
  sideOf(b, target, axes);
}

/** The two ports when the link is to leave and reach chosen sides of the cards. */
export function linkPortsOn(source: GraphNode, target: GraphNode, axes: ScreenAxes, unit: number, sourceSide: SpanSide, targetSide: SpanSide, a: Port, b: Port): void {
  linkSpanOn(source, target, axes, unit, a.at, b.at, sourceSide, targetSide);
  sideOf(a, source, axes);
  sideOf(b, target, axes);
}

function sideOf(port: Port, node: GraphNode, axes: ScreenAxes): void {
  port.x = port.at.dot(axes.right);
  port.y = port.at.dot(axes.up);
  const extent = node.meshes?.cardExtent?.();
  if (!extent || extent.width <= 0 || extent.height <= 0) {
    // a plain node has no side: a link leaves and reaches it any way
    port.sx = port.sy = 0;
    port.sided = false;
    port.low = port.high = 0;
    return;
  }
  outwardAt(node, port.at, axes, outward);
  port.sx = outward.dot(axes.right);
  port.sy = outward.dot(axes.up);
  port.sided = Math.abs(port.sx) + Math.abs(port.sy) > 0.5;
  // it may slide along the side it stands on, clear of the corners of the card
  centre.set(node.x, node.y, node.z);
  const along = horizontal(port) ? centre.dot(axes.up) : centre.dot(axes.right);
  const half = horizontal(port) ? extent.height / 2 : extent.width / 2;
  const keep = sideInset(half);
  port.low = alongSide(along - half, along, half);
  port.high = alongSide(along + half, along, half);
}

/** The two ports of a link, slid along their sides so that the link runs straight between them, when their sides overlap. */
function straightBetween(a: Port, b: Port): OrthoShape | null {
  if (horizontal(a) !== horizontal(b)) return null;
  const [aAt, bAt] = horizontal(a) ? [a.y, b.y] : [a.x, b.x];
  const [low, high] = [Math.max(a.low, b.low), Math.min(a.high, b.high)];
  if (low > high + 1e-9) return null;
  const inside = (value: number): boolean => value >= low - 1e-9 && value <= high + 1e-9;
  // the end that leaves a card keeps its place when it can, so that the dot stays on the row of its key
  const line = inside(aAt) ? aAt : inside(bAt) ? bAt : Math.min(Math.max(aAt, low), high);
  return { kind: 'straight', slideA: line - aAt, slideB: line - bAt, joint: NaN };
}

/**
 * The ways a right-angled link may run, best first: straight, the ends slid along their sides onto a common line; an
 * elbow, when one end stands on a side and the other above or below; or round a middle line, keeping a stub from each
 * card. The router keeps the one that crosses the fewest cards and links.
 */
export function linkShapes(a: Port, b: Port, unit: number, stub = ORTHO_STUB * unit): OrthoShape[] {
  if (!a.sided || !b.sided) return [];
  const shapes: OrthoShape[] = [];
  const straight = straightBetween(a, b);
  if (straight) shapes.push(straight);
  if (horizontal(a) !== horizontal(b)) shapes.push({ kind: 'elbow', slideA: 0, slideB: 0, joint: NaN });
  for (const joint of jointCandidates(a, b, unit, stub)) shapes.push({ kind: 'joint', slideA: 0, slideB: 0, joint, stub });
  return shapes;
}

/**
 * The points a right-angled link passes through, in the axes of the screen: out of the source across its side, along
 * horizontal and vertical lines, and into the target across the side it is reached from. The points are written into
 * `xs` and `ys`, which are reused; the count is returned.
 */
export function orthoPoints(xs: number[], ys: number[], a: Port, b: Port, unit: number, shape: OrthoShape): number {
  xs.length = 0;
  ys.length = 0;
  const ax = a.x + (horizontal(a) ? 0 : shape.slideA);
  const ay = a.y + (horizontal(a) ? shape.slideA : 0);
  xs.push(ax);
  ys.push(ay);
  if (!a.sided || !b.sided) {
    xs.push(b.x);
    ys.push(b.y);
    return 2;
  }
  const bx = b.x + (horizontal(b) ? 0 : shape.slideB);
  const by = b.y + (horizontal(b) ? shape.slideB : 0);
  if (shape.kind === 'route' && shape.via) {
    for (let at = 0; at + 1 < shape.via.length; at += 2) {
      xs.push(shape.via[at]);
      ys.push(shape.via[at + 1]);
    }
    xs.push(bx);
    ys.push(by);
    return compact(xs, ys);
  }
  const out = horizontal(a);
  const reaches = horizontal(b);
  // a shape routed before the view turned still holds a line from the old screen axes: keep that turn between the
  // cards as they stand now, so the link cannot leave their envelope to come back (routing itself does not rerun)
  const stub = shape.stub ?? unit * ORTHO_STUB;
  const exit = out ? a.x : a.y;
  const far = out ? b.x : b.y;
  // a link routed round a card in its way keeps the room it took, so that the middle line still clears it
  const room = stub + (shape.reach ?? 0);
  const joint = Number.isFinite(shape.joint) ? Math.max(Math.min(exit, far) - room, Math.min(Math.max(exit, far) + room, shape.joint)) : shape.joint;
  if (shape.kind === 'straight') {
    xs.push(bx);
    ys.push(by);
  } else if (shape.kind === 'elbow') {
    // it leaves across a side and reaches the card above or below, or the other way round
    if (out) {
      xs.push(bx, bx);
      ys.push(ay, by);
    } else {
      xs.push(ax, bx);
      ys.push(by, by);
    }
  } else if (out && reaches) {
    xs.push(joint, joint, bx);
    ys.push(ay, by, by);
  } else if (!out && !reaches) {
    xs.push(ax, bx, bx);
    ys.push(joint, joint, by);
  } else if (out) {
    const deep = by + Math.sign(b.sy) * (stub + (shape.depth ?? 0));
    xs.push(joint, joint, bx, bx);
    ys.push(ay, deep, deep, by);
  } else {
    const deep = bx + Math.sign(b.sx) * (stub + (shape.depth ?? 0));
    xs.push(ax, deep, deep, bx);
    ys.push(joint, joint, by, by);
  }
  return compact(xs, ys);
}

const roundXs: number[] = [];
const roundYs: number[] = [];

const arc = [1 / 3, 2 / 3];

/** Cuts each corner of a path with an arc of `radius` at most, so that a right-angled link turns the way a curve does. */
function roundPath(xs: number[], ys: number[], count: number, radius: number): number {
  roundXs.length = 0;
  roundYs.length = 0;
  roundXs.push(xs[0]);
  roundYs.push(ys[0]);
  for (let at = 1; at + 1 < count; at++) {
    const [px, py] = [xs[at], ys[at]];
    const [inX, inY] = [px - xs[at - 1], py - ys[at - 1]];
    const [outX, outY] = [xs[at + 1] - px, ys[at + 1] - py];
    const [inLength, outLength] = [Math.hypot(inX, inY), Math.hypot(outX, outY)];
    // half a piece on each side at most, so that the arc never runs past the next corner
    const cut = Math.min(radius, inLength / 2, outLength / 2);
    if (cut < 1e-6) {
      roundXs.push(px);
      roundYs.push(py);
      continue;
    }
    const [ax, ay] = [px - (inX / inLength) * cut, py - (inY / inLength) * cut];
    const [bx, by] = [px + (outX / outLength) * cut, py + (outY / outLength) * cut];
    roundXs.push(ax);
    roundYs.push(ay);
    for (const t of arc) {
      const [from, to] = [1 - t, t];
      roundXs.push(from * from * ax + 2 * from * to * px + to * to * bx);
      roundYs.push(from * from * ay + 2 * from * to * py + to * to * by);
    }
    roundXs.push(bx);
    roundYs.push(by);
  }
  if (count > 1) {
    roundXs.push(xs[count - 1]);
    roundYs.push(ys[count - 1]);
  }
  return Math.min(roundXs.length, MAX_ORTHO_POINTS);
}

/** The points of a link drawn right-angled, in the scene: `orthoPoints` lifted onto the plane of the screen, its corners cut. */
export function linkPolyline(into: THREE.Vector3[], source: GraphNode, target: GraphNode, axes: ScreenAxes, unit: number, shape: OrthoShape | null | undefined): number {
  const a = portA;
  const b = portB;
  if (shape?.fromSide && shape?.toSide) linkPortsOn(source, target, axes, unit, shape.fromSide, shape.toSide, a, b);
  else linkPorts(source, target, axes, unit, a, b);
  const straight: OrthoShape = { kind: 'straight', slideA: 0, slideB: 0, joint: NaN };
  const count = orthoPoints(xs, ys, a, b, unit, shape ?? straight);
  const rounded = roundPath(xs, ys, count, CORNER_RADIUS * unit);
  for (let at = 0; at < rounded; at++) into[at].copy(a.at).addScaledVector(axes.right, roundXs[at] - a.x).addScaledVector(axes.up, roundYs[at] - a.y);
  // the ends lie exactly on the borders, wherever along their sides they slid
  if (rounded > 0) {
    into[0].copy(a.at);
    if (a.sided) into[0].addScaledVector(horizontal(a) ? axes.up : axes.right, shape?.slideA ?? 0);
    into[rounded - 1].copy(b.at);
    if (b.sided) into[rounded - 1].addScaledVector(horizontal(b) ? axes.up : axes.right, shape?.slideB ?? 0);
  }
  return rounded;
}

/**
 * Takes a way routed earlier and puts its two ends back on the cards as they stand now: the view may have turned since
 * it was routed, but an arrow must still land on the card it points to. The bends between the ends stay where they were.
 */
export function followPolyline(fresh: readonly THREE.Vector3[], freshCount: number, routed: readonly THREE.Vector3[], into: THREE.Vector3[]): number {
  const count = Math.min(routed.length, into.length);
  for (let at = 0; at < count; at++) into[at].copy(routed[at]);
  if (count > 0 && freshCount > 0) {
    into[0].copy(fresh[0]);
    into[count - 1].copy(fresh[freshCount - 1]);
  }
  return count;
}

const portA: Port = { at: new THREE.Vector3(), x: 0, y: 0, sx: 0, sy: 0, sided: false, low: 0, high: 0 };
const portB: Port = { at: new THREE.Vector3(), x: 0, y: 0, sx: 0, sy: 0, sided: false, low: 0, high: 0 };
const xs: number[] = [];
const ys: number[] = [];

/**
 * Where the middle line of a right-angled link may run along the axis it leaves its card on: past the stub of each
 * card it joins, never across either of them or beyond the span they enclose. Tried nearest first; the router keeps
 * the one that crosses the fewest.
 */
export function jointCandidates(a: Port, b: Port, unit: number, reach = ORTHO_STUB * unit): number[] {
  if (!a.sided || !b.sided) return [];
  const stub = reach;
  const out = horizontal(a);
  const exit = out ? a.x : a.y;
  const direction = Math.sign(out ? a.sx : a.sy) || 1;
  const far = out ? b.x : b.y;
  const values: number[] = [];
  const add = (value: number): void => {
    if (!validJoint(a, b, value, stub) || values.some((other) => Math.abs(other - value) < 1e-9)) return;
    values.push(value);
  };
  add(exit + direction * stub);
  const ahead = (far - exit) * direction;
  if (ahead > stub) {
    for (const share of [0.25, 0.5, 0.75]) add(exit + direction * ahead * share);
    add(exit + direction * ahead);
  }
  // just before the card reached: links that leave one card part there, each turning in towards its own target
  if (out === horizontal(b)) for (const share of [1, 3]) add(far + Math.sign(out ? b.sx : b.sy) * stub * share);
  add(direction > 0 ? Math.max(exit, far) + stub : Math.min(exit, far) - stub);
  add(exit + direction * stub * 3);
  return values;
}

/**
 * Whether a middle line can be used: clear of the stubs of both cards it joins, on the way out of the source, and
 * within the span of the two cards. A line beyond the card the link reaches makes it leave the drawing and come back,
 * which is how an arrow ends up far outside the cards it joins.
 */
export function validJoint(a: Port, b: Port, value: number, stub: number): boolean {
  if (!a.sided || !b.sided || !Number.isFinite(value)) return false;
  const out = horizontal(a);
  const reaches = horizontal(b);
  const exit = out ? a.x : a.y;
  const direction = Math.sign(out ? a.sx : a.sy) || 1;
  if ((value - exit) * direction < stub - 1e-9) return false;
  const far = out ? b.x : b.y;
  const last = direction > 0 ? Math.max(exit, far) + stub : Math.min(exit, far) - stub;
  if ((last - value) * direction < -1e-9) return false;
  if (out === reaches) {
    const beside = out ? b.sx : b.sy;
    if ((value - far) * Math.sign(beside) < stub - 1e-9) return false;
  }
  return true;
}

/** Drops the points on a straight run between two others, and those repeated, keeping the turns. */
function compact(xs: number[], ys: number[]): number {
  let kept = 0;
  for (let at = 0; at < xs.length; at++) {
    if (kept > 0 && Math.abs(xs[at] - xs[kept - 1]) < 1e-9 && Math.abs(ys[at] - ys[kept - 1]) < 1e-9) continue;
    xs[kept] = xs[at];
    ys[kept] = ys[at];
    kept++;
  }
  let next = 1;
  for (let at = 1; at < kept - 1; at++) {
    const [ax, ay] = [xs[next - 1], ys[next - 1]];
    const [bx, by] = [xs[at], ys[at]];
    const [cx, cy] = [xs[at + 1], ys[at + 1]];
    const straight = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    // the middle point only goes when the next one lies beyond it, along the same line
    const [along, past] = [(bx - ax) * (cx - ax) + (by - ay) * (cy - ay), (bx - ax) * (bx - ax) + (by - ay) * (by - ay)];
    if (Math.abs(straight) < 1e-9 && along > past + 1e-9) continue;
    xs[next] = bx;
    ys[next] = by;
    next++;
  }
  if (kept > 1) {
    xs[next] = xs[kept - 1];
    ys[next] = ys[kept - 1];
    next++;
  }
  return Math.max(2, next);
}

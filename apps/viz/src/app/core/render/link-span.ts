import * as THREE from 'three';

import type { GraphNode } from '../graph/graph-node';
import { KEY_TARGETS, type TableKey, decodeKeys, keyTowards } from '../graph/table-keys';
import { borderDistance } from './card-border';
import { BOX_ENTRY, type BoxEntry } from './layer-links';

/** Room kept under the boxes of the layers by a link going under them to the box it reaches, in node radii. */
export const GUTTER = 4;

/** The axes of the screen: the cards face the camera, so their borders lie along them. */
export interface ScreenAxes {
  right: THREE.Vector3;
  up: THREE.Vector3;
}

/**
 * How the links of a data model are curved, from the settings: how far the handles reach (`tension`, a share of the
 * distance between the ends), how much an end turns to cross the side of its card (`pull`), how far a link may be bent
 * aside out of the way of the cards (`detour`, a share of the distance between its ends, 0: never), the room kept
 * around a card (`clearance`, in node radii), and whether a link may also bend in an S (`twists`: its two handles
 * moved aside each its own way, a second control of its shape).
 */
export interface CurveStyle {
  tension: number;
  pull: number;
  detour: number;
  clearance: number;
  twists: boolean;
}

export const DEFAULT_CURVE: CurveStyle = { tension: 0.3, pull: 0.35, detour: 0.6, clearance: 0.6, twists: false };

const finite = (value: number): number => (Number.isFinite(value) ? value : 0);
const middleOf = (node: GraphNode, into: THREE.Vector3): THREE.Vector3 => into.set(finite(node.x), finite(node.y), finite(node.z));

/** The distance from the middle of a node to its border along `direction`: the edge of a card, the radius of a plain node. */
export function reachOf(node: GraphNode, direction: THREE.Vector3, axes: ScreenAxes, unit: number): number {
  const extent = node.meshes?.cardExtent?.();
  if (!extent) return node.read<number>('radius') ?? unit;
  return borderDistance(direction, axes.right, axes.up, extent.width / 2, extent.height / 2);
}

/** The key of `source` leading to `target`, if its card lists one. */
const keyOf = (source: GraphNode, target: GraphNode): TableKey | undefined => keyTowards(decodeKeys(source.read<string>(KEY_TARGETS)), target.id);

/** How far above the middle of the card of `node` the row of `column` stands, if it lists it. */
const rowOf = (node: GraphNode, column: string | undefined): number | null => (column === undefined ? null : (node.meshes?.rowOffset?.(column) ?? null));

/** How far above the middle of the card of `source` the row of the key leading to `target` stands, if it lists one. */
const keyRow = (source: GraphNode, target: GraphNode): number | null => rowOf(source, keyOf(source, target)?.columns[0]);

const toward = new THREE.Vector3();
const middle = new THREE.Vector3();
const back = new THREE.Vector3();

/**
 * Where a link leaves its source and reaches its target, on the borders of what they are drawn as. A link made by a
 * key of a table starts from the row of that key, on the side of the card facing the table it leads to; any other
 * starts where the way to the middle of its target leaves its border. It ends where the way from its start to the
 * middle of its target crosses the border of the target: it aims at the middle and stops at the border. A link to the
 * box of a layer (see `BoxEntry`) ends on its bottom side, in the half facing its source.
 */
export function linkSpan(source: GraphNode, target: GraphNode, axes: ScreenAxes, unit: number, from: THREE.Vector3, to: THREE.Vector3): void {
  middleOf(source, from);
  middleOf(target, to);
  const entry = target.read<BoxEntry>(BOX_ENTRY);
  if (entry) {
    // the bottom side of the box, in the half facing the source
    const side = Math.sign(toward.subVectors(from, to).dot(axes.right)) || 1;
    to.addScaledVector(axes.up, -entry.box.halfHeight).addScaledVector(axes.right, (side * entry.box.halfWidth) / 2);
  }
  const sourceExtent = source.meshes?.cardExtent?.();
  const row = sourceExtent ? keyRow(source, target) : null;
  const side = Math.sign(toward.subVectors(to, from).dot(axes.right)) || 1;
  if (row !== null && sourceExtent) from.addScaledVector(axes.up, row).addScaledVector(axes.right, (side * sourceExtent.width) / 2);
  else {
    toward.subVectors(to, from).normalize();
    from.addScaledVector(toward, reachOf(source, toward, axes, unit));
  }
  if (entry) return;
  toward.subVectors(middleOf(target, middle), from).normalize();
  to.addScaledVector(toward, -reachOf(target, back.copy(toward).negate(), axes, unit));
}

/** How far the handles of a curve reach from its ends, as a share of the distance between them, unless set otherwise. */
export const HANDLE_SHARE = DEFAULT_CURVE.tension;

/**
 * How much a link turns, at an end on the side of a card, to leave or reach it across that side rather than straight
 * at the other end: a little, so that it does not run along the side, and no more, so that it stays as straight as it can.
 */
export const SIDE_PULL = DEFAULT_CURVE.pull;

/** How far the third of a cubic moves aside when its two handles move apart, each by one: an S of one. */
const TWIST_REACH = 2 / 9;

/**
 * The least a link heads out of the card it leaves or reaches, across the side it is on (the cosine of the angle with
 * the way straight across): a link whose straight way runs along the side, or back over the card, turns out further.
 */
export const LEAST_OUT = 0.5;

const centre = new THREE.Vector3();
const offset = new THREE.Vector3();

/**
 * The way out of `node` at `point`, a point of its border: across the side of a card it lies on (a card faces the
 * camera, its sides lie along the axes of the screen), away from the middle of a plain node.
 */
export function outwardAt(node: GraphNode, point: THREE.Vector3, axes: ScreenAxes, into: THREE.Vector3): THREE.Vector3 {
  offset.subVectors(point, middleOf(node, centre));
  const extent = node.meshes?.cardExtent?.();
  if (extent && extent.width > 0 && extent.height > 0) {
    const across = offset.dot(axes.right) / (extent.width / 2);
    const high = offset.dot(axes.up) / (extent.height / 2);
    return Math.abs(across) >= Math.abs(high) ? into.copy(axes.right).multiplyScalar(Math.sign(across) || 1) : into.copy(axes.up).multiplyScalar(Math.sign(high) || 1);
  }
  return offset.lengthSq() > 1e-12 ? into.copy(offset).normalize() : into.set(0, 0, 0);
}

const startWay = new THREE.Vector3();
const endWay = new THREE.Vector3();
const straight = new THREE.Vector3();
const across = new THREE.Vector3();
const aside = new THREE.Vector3();

/** The way across the screen perpendicular to `way`, to its left: the side a link bent by a positive amount bulges to. */
export function leftOf(way: THREE.Vector3, axes: ScreenAxes, into: THREE.Vector3): THREE.Vector3 {
  const across = way.dot(axes.right);
  const high = way.dot(axes.up);
  into.copy(axes.right).multiplyScalar(-high).addScaledVector(axes.up, across);
  const length = into.length();
  return length > 1e-9 ? into.divideScalar(length) : into.copy(axes.up);
}

/** Turns `way`, the straight way of a link at one of its ends, a little towards `side`, the way across the border there. */
function pulled(way: THREE.Vector3, side: THREE.Vector3, into: THREE.Vector3, least: number): THREE.Vector3 {
  if (side.lengthSq() === 0) return into.copy(way);
  across.copy(side);
  // as little as it takes to head out of the card: along its side, or back over it, it would cross it
  for (let pull = Math.max(least, 1e-3); ; pull *= 2) {
    into.copy(across).multiplyScalar(pull).add(way);
    const length = into.length();
    if (length < 1e-9) return into.copy(across);
    into.divideScalar(length);
    if (into.dot(across) >= LEAST_OUT || pull > 16) return into;
  }
}

const along = (point: { x: number; y: number; z: number }, axis: THREE.Vector3): number => point.x * axis.x + point.y * axis.y + point.z * axis.z;

/**
 * Bends a link reaching the box of a layer (see `BoxEntry`) under the boxes of the row between its ends, its own and
 * that of its source included: it comes up into the bottom side of the box, its middle `GUTTER` under the lowest of them.
 */
function underTheRow(entry: BoxEntry, axes: ScreenAxes, unit: number, curve: THREE.CubicBezierCurve3): void {
  const { v0: from, v1, v2, v3: to } = curve;
  const [a, b] = [along(from, axes.right), along(to, axes.right)];
  const [left, right] = [Math.min(a, b), Math.max(a, b)];
  let floor = Math.min(along(from, axes.up), along(to, axes.up));
  for (const box of entry.row) {
    const middle = along(box.center, axes.right);
    if (middle + box.halfWidth >= left && middle - box.halfWidth <= right) floor = Math.min(floor, along(box.center, axes.up) - box.halfHeight);
  }
  floor -= GUTTER * unit;
  // the middle of a cubic is an eighth of its ends and three eighths of each handle: both handles as low as it takes,
  // the last one right under the end (below the lowest box, so under the end), for the link to come up into the box
  const low = (8 * floor - along(from, axes.up) - along(to, axes.up)) / 6;
  v2.copy(to).addScaledVector(axes.up, low - along(to, axes.up));
  const high = along(v1, axes.up);
  if (high > low) v1.addScaledVector(axes.up, low - high);
}

/** A link from a node to itself: out of its right side (the row of its key, on a card), back in from the top. */
function loopOf(node: GraphNode, axes: ScreenAxes, unit: number, curve: THREE.CubicBezierCurve3): void {
  const { v0, v1, v2, v3 } = curve;
  middleOf(node, v0);
  middleOf(node, v3);
  const extent = node.meshes?.cardExtent?.();
  const [halfWidth, halfHeight] = extent ? [extent.width / 2, extent.height / 2] : [reachOf(node, axes.right, axes, unit), reachOf(node, axes.up, axes, unit)];
  const row = extent ? keyRow(node, node) : null;
  v0.addScaledVector(axes.right, halfWidth).addScaledVector(axes.up, row ?? 0);
  v3.addScaledVector(axes.up, halfHeight).addScaledVector(axes.right, extent ? halfWidth / 2 : 0);
  const handle = Math.max(3 * unit, Math.min(halfWidth, halfHeight) * 1.5);
  v1.copy(v0).addScaledVector(axes.right, handle);
  v2.copy(v3).addScaledVector(axes.up, handle);
}

/**
 * The curve a link is drawn along, from where it leaves its source to where it reaches its target (see `linkSpan`):
 * a cubic Bézier as straight as it can be. It leaves heading at the other end, turned only a little on the side of a
 * card to leave it across that side, and comes in aiming at the middle of what it reaches; between plain nodes it is a
 * straight line. `bend` moves its middle that
 * far aside, to the left of the way it goes (see `leftOf`): around the cards in its way, apart from the links joining
 * the same tables (see `routeBends`); `twist` moves its first third that far to the left and its last third as far to
 * the right, an S. Not `curved`, the handles lie on the straight line whatever the ends. `style` sets the tension of
 * the handles and the turn at the ends.
 */
export function linkCurve(
  source: GraphNode,
  target: GraphNode,
  axes: ScreenAxes,
  unit: number,
  curve: THREE.CubicBezierCurve3,
  curved = true,
  bend = 0,
  twist = 0,
  style: Pick<CurveStyle, 'tension' | 'pull'> = DEFAULT_CURVE,
): void {
  if (curved && source === target) return loopOf(source, axes, unit, curve);
  const { v0: from, v1, v2, v3: to } = curve;
  linkSpan(source, target, axes, unit, from, to);
  const chord = from.distanceTo(to);
  if (!curved || chord < 1e-9) {
    v1.lerpVectors(from, to, 1 / 3);
    v2.lerpVectors(from, to, 2 / 3);
    return;
  }
  const handle = style.tension * chord;
  straight.subVectors(to, from).divideScalar(chord);
  // a plain node has no side: its way out is towards the other end
  pulled(straight, outwardAt(source, from, axes, startWay), startWay, style.pull);
  // it comes in aiming at the middle of what it reaches: its last handle on the way out from there
  endWay.subVectors(to, middleOf(target, middle));
  if (endWay.lengthSq() > 1e-12) endWay.normalize();
  else endWay.copy(straight).negate();
  v1.copy(from).addScaledVector(startWay, handle);
  v2.copy(to).addScaledVector(endWay, handle);
  const entry = target.read<BoxEntry>(BOX_ENTRY);
  if (entry) underTheRow(entry, axes, unit, curve);
  if (bend !== 0 || twist !== 0) {
    // the middle of a cubic moves by three quarters of what both its handles move; its thirds by two ninths of what they move apart
    leftOf(straight, axes, aside);
    v1.addScaledVector(aside, (4 / 3) * bend + twist / TWIST_REACH);
    v2.addScaledVector(aside, (4 / 3) * bend - twist / TWIST_REACH);
  }
}

/** The way a curve heads at its start (`end` false) or at its end, a unit vector (any way it leaves when its handles are on its ends). */
export function headingOf(curve: THREE.CubicBezierCurve3, end: boolean, into: THREE.Vector3): THREE.Vector3 {
  const { v0, v1, v2, v3 } = curve;
  const points = end ? [v3, v2, v1, v0] : [v0, v1, v2, v3];
  for (let index = 1; index < points.length; index++) {
    into.subVectors(points[index], points[0]);
    if (into.lengthSq() > 1e-12) return end ? into.normalize().negate() : into.normalize();
  }
  return into.set(0, 1, 0);
}

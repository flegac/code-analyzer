import * as THREE from 'three';

import type { GraphNode } from '../graph/graph-node';
import { KEY_TARGETS, type TableKey, decodeKeys, keyTowards } from '../graph/table-keys';
import { VAULT_ATTRIBUTE } from '../graph/vault';
import { borderDistance } from './card-border';

/** The axes of the screen: the cards face the camera, so their borders lie along them. */
export interface ScreenAxes {
  right: THREE.Vector3;
  up: THREE.Vector3;
}

/**
 * How the links of a data model are drawn, from the settings: `orthogonal` runs them out of a card across its side and
 * then along the horizontal and vertical lines of the screen (see `linkPolyline`); otherwise they curve as a cubic
 * Bézier, whose handles reach `tension` of the way between the ends, turn `pull` across the side of a card, bend aside
 * out of the way of the cards by at most `detour` (a share of the distance between the ends, 0: never), keep
 * `clearance` around a card (in node radii) and, with `twists`, may bend in an S.
 */
export interface CurveStyle {
  orthogonal: boolean;
  tension: number;
  pull: number;
  detour: number;
  clearance: number;
  twists: boolean;
}

export const DEFAULT_CURVE: CurveStyle = { orthogonal: true, tension: 0.3, pull: 0.35, detour: 0.6, clearance: 0.6, twists: false };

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
export const keyRow = (source: GraphNode, target: GraphNode): number | null => rowOf(source, keyOf(source, target)?.columns[0]);

/**
 * The row a link leaves from: a Data Vault satellite goes straight to its hub or link, across the side facing it.
 * The key it holds names that table, but putting its start on a vertical side makes an aligned pair turn right and
 * come back, which is not what a satellite link means.
 */
const startRow = (source: GraphNode, target: GraphNode): number | null => {
  const kind = source.read<string>(VAULT_ATTRIBUTE);
  const to = target.read<string>(VAULT_ATTRIBUTE);
  if (kind === 'satellite' && (to === 'hub' || to === 'link')) return null;
  return keyRow(source, target);
};

/** An outward side of a card in the axes of the screen: one of the two components is ±1, the other 0. */
export interface SpanSide {
  x: number;
  y: number;
}

/**
 * Puts the ends on chosen sides of the two cards. The start keeps the row of its key when it leaves across a vertical
 * side; the end may reach any side, since where it arrives on a card does not matter.
 */
export function linkSpanOn(source: GraphNode, target: GraphNode, axes: ScreenAxes, unit: number, from: THREE.Vector3, to: THREE.Vector3, sourceSide: SpanSide, targetSide: SpanSide): void {
  const sourceExtent = source.meshes?.cardExtent?.();
  const targetExtent = target.meshes?.cardExtent?.();
  if (!sourceExtent || !targetExtent || sourceExtent.width <= 0 || sourceExtent.height <= 0 || targetExtent.width <= 0 || targetExtent.height <= 0) {
    linkSpan(source, target, axes, unit, from, to);
    return;
  }
  middleOf(source, from);
  if (sourceSide.x !== 0) from.addScaledVector(axes.right, (sourceSide.x * sourceExtent.width) / 2).addScaledVector(axes.up, startRow(source, target) ?? 0);
  else from.addScaledVector(axes.up, (sourceSide.y * sourceExtent.height) / 2);
  middleOf(target, to);
  if (targetSide.x !== 0) to.addScaledVector(axes.right, (targetSide.x * targetExtent.width) / 2);
  else to.addScaledVector(axes.up, (targetSide.y * targetExtent.height) / 2);
}

const toward = new THREE.Vector3();
const middle = new THREE.Vector3();
const back = new THREE.Vector3();

/**
 * Where a link leaves its source and reaches its target, on the borders of what they are drawn as. A link made by a
 * key of a table starts from the row of that key, on the side of the card facing the table it leads to; any other
 * starts where the way to the middle of its target leaves its border. It ends where the way from its start to the
 * middle of its target crosses the border of the target: it aims at the middle and stops at the border.
 */
export function linkSpan(source: GraphNode, target: GraphNode, axes: ScreenAxes, unit: number, from: THREE.Vector3, to: THREE.Vector3): void {
  middleOf(source, from);
  middleOf(target, to);
  const sourceExtent = source.meshes?.cardExtent?.();
  const row = sourceExtent ? startRow(source, target) : null;
  const side = Math.sign(toward.subVectors(to, from).dot(axes.right)) || 1;
  if (row !== null && sourceExtent) from.addScaledVector(axes.up, row).addScaledVector(axes.right, (side * sourceExtent.width) / 2);
  else {
    toward.subVectors(to, from).normalize();
    from.addScaledVector(toward, reachOf(source, toward, axes, unit));
  }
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

import * as THREE from 'three';

import type { GraphNode } from '../../graph/model/graph-node';
import { KEY_TARGETS, type TableKey, decodeKeys, keyTowards } from '../../graph/model/table-keys';
import { VAULT_ATTRIBUTE } from '../../graph/model/vault';
import { alongSide, borderDistance, sideInset } from '../nodes/card-border';

/** Where the two ends of one link stand along the sides they leave and reach. */
export interface EndSlots {
  source?: number;
  target?: number;
}

export { SIDE_MARGIN, alongSide, sideInset } from '../nodes/card-border';

/** The axes of the screen: the cards face the camera, so their borders lie along them. */
export interface ScreenAxes {
  right: THREE.Vector3;
  up: THREE.Vector3;
}

/**
 * How the links of a data model are drawn, from the settings: `straight` runs them from the border of a card to the
 * border of the other without following the axes of the screen; `orthogonal` runs them out of a card across its side
 * and then along the horizontal and vertical lines (see `linkPolyline`); otherwise they curve as a cubic Bézier, whose
 * handles reach `tension` of the way between the ends, turn `pull` across the side of a card, bend aside out of the way
 * of the cards by at most `detour` (a share of the distance between the ends, 0: never), keep `clearance` around a card
 * (in node radii) and, with `twists`, may bend in an S.
 */
export interface CurveStyle {
  /** Go straight from card to card, without routing along the axes of the screen. Takes precedence over `orthogonal`. */
  straight: boolean;
  orthogonal: boolean;
  tension: number;
  pull: number;
  detour: number;
  clearance: number;
  twists: boolean;
  /**
   * How near, in node radii, the links reaching one table must come on their way to it to meet and run on as one line
   * (see `gatherPaths`); 0: they never meet. Unset: `DEFAULT_BUNDLE`.
   */
  bundle?: number;
}

export const DEFAULT_CURVE: CurveStyle = { straight: false, orthogonal: false, tension: 0.3, pull: 0.35, detour: 0.6, clearance: 0.6, twists: false };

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

/** Whether the link leaves its source from the row of a key: its start is then fixed on the side, and does not slide. */
export const startsOnRow = (source: GraphNode, target: GraphNode): boolean => startRow(source, target) !== null && source.meshes?.cardExtent?.() !== undefined;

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
  if (sourceSide.x !== 0) from.addScaledVector(axes.right, (sourceSide.x * sourceExtent.width) / 2).addScaledVector(axes.up, alongSide(startRow(source, target) ?? 0, 0, sourceExtent.height / 2));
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
  const targetExtent = target.meshes?.cardExtent?.();
  if (
    sourceExtent && targetExtent &&
    sourceExtent.width > 0 && sourceExtent.height > 0 && targetExtent.width > 0 && targetExtent.height > 0 &&
    Number.isFinite(source.x + source.y + target.x + target.y)
  ) {
    const [sourceSide, targetSide] = facingSides(source.x, source.y, sourceExtent.width / 2, sourceExtent.height / 2, target.x, target.y, targetExtent.width / 2, targetExtent.height / 2);
    if (placeOnSides(source, target, axes, from, to, sourceSide, targetSide)) return;
  }
  const row = sourceExtent ? startRow(source, target) : null;
  const side = Math.sign(toward.subVectors(to, from).dot(axes.right)) || 1;
  if (row !== null && sourceExtent) from.addScaledVector(axes.up, row).addScaledVector(axes.right, (side * sourceExtent.width) / 2);
  else {
    toward.subVectors(to, from).normalize();
    from.addScaledVector(toward, reachOf(source, toward, axes, unit));
  }
  clampOnCard(source, from, axes);
  toward.subVectors(middleOf(target, middle), from).normalize();
  to.addScaledVector(toward, -reachOf(target, back.copy(toward).negate(), axes, unit));
  clampOnCard(target, to, axes);
}

/** Scratch places for the ends of a link once they are brought onto the sides that face one another. */
const squaredFrom = new THREE.Vector3();
const squaredTo = new THREE.Vector3();
const squaredCentreA = new THREE.Vector3();
const squaredCentreB = new THREE.Vector3();

/**
 * The two parallel side pairs a link may use: left/right or top/bottom, facing one another on each card. The pair
 * chosen is the one whose sides stand farthest apart: the link then runs through the roomier corridor instead of
 * squeezing between sides that almost touch. A tie goes to the left/right pair, along the flow of a data model.
 */
export function facingSides(
  ax: number, ay: number, aHalfWidth: number, aHalfHeight: number,
  bx: number, by: number, bHalfWidth: number, bHalfHeight: number,
): [SpanSide, SpanSide] {
  const across = Math.max(0, Math.abs(bx - ax) - aHalfWidth - bHalfWidth);
  const high = Math.max(0, Math.abs(by - ay) - aHalfHeight - bHalfHeight);
  const sx = Math.sign(bx - ax) || 1;
  const sy = Math.sign(by - ay) || 1;
  return high > across + 1e-9 ? [{ x: 0, y: sy }, { x: 0, y: -sy }] : [{ x: sx, y: 0 }, { x: -sx, y: 0 }];
}

/**
 * Puts the two ends on the sides given, facing one another, at the same place along those sides when they can share
 * one: the line then reaches each border straight across it. A key row is kept on a vertical side only.
 */
function placeOnSides(source: GraphNode, target: GraphNode, axes: ScreenAxes, from: THREE.Vector3, to: THREE.Vector3, sourceSide: SpanSide, targetSide: SpanSide, slots?: EndSlots): boolean {
  const sourceExtent = source.meshes?.cardExtent?.();
  const targetExtent = target.meshes?.cardExtent?.();
  if (!sourceExtent || !targetExtent || sourceExtent.width <= 0 || sourceExtent.height <= 0 || targetExtent.width <= 0 || targetExtent.height <= 0) return false;
  middleOf(source, squaredCentreA);
  middleOf(target, squaredCentreB);
  const [ax, ay] = [squaredCentreA.dot(axes.right), squaredCentreA.dot(axes.up)];
  const [bx, by] = [squaredCentreB.dot(axes.right), squaredCentreB.dot(axes.up)];
  const vertical = sourceSide.x !== 0;
  const [aCentre, bCentre] = vertical ? [ay, by] : [ax, bx];
  const [aHalf, bHalf] = vertical ? [sourceExtent.height / 2, targetExtent.height / 2] : [sourceExtent.width / 2, targetExtent.width / 2];
  const row = vertical ? startRow(source, target) : null;
  const natural = row === null ? (aCentre + bCentre) / 2 : aCentre + row;
  // links sharing a side take the place kept for them there, so that they cross one another as little as possible
  const aWanted = slots?.source ?? natural;
  const bWanted = slots?.target ?? natural;
  // when the sides overlap along their length, one line serves both ends unless each has its own place
  const [low, high] = [Math.max(aCentre - aHalf + sideInset(aHalf), bCentre - bHalf + sideInset(bHalf)), Math.min(aCentre + aHalf - sideInset(aHalf), bCentre + bHalf - sideInset(bHalf))];
  const shared = low <= high + 1e-9 && slots?.source === undefined && slots?.target === undefined ? Math.max(low, Math.min(high, natural)) : null;
  const aAlong = alongSide(shared ?? aWanted, aCentre, aHalf);
  const bAlong = alongSide(shared ?? bWanted, bCentre, bHalf);
  if (vertical) {
    squaredFrom.copy(squaredCentreA).addScaledVector(axes.right, (sourceSide.x * sourceExtent.width) / 2).addScaledVector(axes.up, aAlong - aCentre);
    squaredTo.copy(squaredCentreB).addScaledVector(axes.right, (targetSide.x * targetExtent.width) / 2).addScaledVector(axes.up, bAlong - bCentre);
  } else {
    squaredFrom.copy(squaredCentreA).addScaledVector(axes.up, (sourceSide.y * sourceExtent.height) / 2).addScaledVector(axes.right, aAlong - aCentre);
    squaredTo.copy(squaredCentreB).addScaledVector(axes.up, (targetSide.y * targetExtent.height) / 2).addScaledVector(axes.right, bAlong - bCentre);
  }
  from.copy(squaredFrom);
  to.copy(squaredTo);
  return true;
}

/** Brings both ends onto the sides of the cards that face one another (see `facingSides`). */
function squareEnds(source: GraphNode, target: GraphNode, axes: ScreenAxes, from: THREE.Vector3, to: THREE.Vector3, slots?: EndSlots): void {
  const sourceExtent = source.meshes?.cardExtent?.();
  const targetExtent = target.meshes?.cardExtent?.();
  if (!sourceExtent || !targetExtent || sourceExtent.width <= 0 || sourceExtent.height <= 0 || targetExtent.width <= 0 || targetExtent.height <= 0) return;
  const [ax, ay] = [source.x, source.y];
  const [bx, by] = [target.x, target.y];
  const [sourceSide, targetSide] = facingSides(ax, ay, sourceExtent.width / 2, sourceExtent.height / 2, bx, by, targetExtent.width / 2, targetExtent.height / 2);
  placeOnSides(source, target, axes, from, to, sourceSide, targetSide, slots);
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

/** The side of a card a point at its border stands on, with its place along that side kept clear of the corners. */
const sideWay = new THREE.Vector3();
function clampOnCard(node: GraphNode, point: THREE.Vector3, axes: ScreenAxes): void {
  const extent = node.meshes?.cardExtent?.();
  if (!extent || extent.width <= 0 || extent.height <= 0) return;
  outwardAt(node, point, axes, sideWay);
  const origin = middleOf(node, centre);
  if (Math.abs(sideWay.dot(axes.right)) > 0.5) {
    const along = point.dot(axes.up) - origin.dot(axes.up);
    point
      .copy(origin)
      .addScaledVector(axes.right, (Math.sign(sideWay.dot(axes.right)) || 1) * extent.width * 0.5)
      .addScaledVector(axes.up, alongSide(along, 0, extent.height * 0.5));
  } else {
    const along = point.dot(axes.right) - origin.dot(axes.right);
    point
      .copy(origin)
      .addScaledVector(axes.up, (Math.sign(sideWay.dot(axes.up)) || 1) * extent.height * 0.5)
      .addScaledVector(axes.right, alongSide(along, 0, extent.width * 0.5));
  }
}

const startWay = new THREE.Vector3();
const endWay = new THREE.Vector3();
const outward = new THREE.Vector3();
const straight = new THREE.Vector3();
const aside = new THREE.Vector3();

/** The way across the screen perpendicular to `way`, to its left: the side a link bent by a positive amount bulges to. */
export function leftOf(way: THREE.Vector3, axes: ScreenAxes, into: THREE.Vector3): THREE.Vector3 {
  const across = way.dot(axes.right);
  const high = way.dot(axes.up);
  into.copy(axes.right).multiplyScalar(-high).addScaledVector(axes.up, across);
  const length = into.length();
  return length > 1e-9 ? into.divideScalar(length) : into.copy(axes.up);
}

/** `side` square to `way` (a unit vector), into `into`: false when it runs along `way`, and gives no way aside. */
function sideways(side: THREE.Vector3, way: THREE.Vector3, into: THREE.Vector3): boolean {
  into.copy(side).addScaledVector(way, -side.dot(way));
  const length = into.length();
  if (length < 1e-6) return false;
  into.divideScalar(length);
  return true;
}

/** A link from a node to itself: out of its right side (the row of its key, on a card), back in from the top. */
function loopOf(node: GraphNode, axes: ScreenAxes, unit: number, curve: THREE.CubicBezierCurve3): void {
  const { v0, v1, v2, v3 } = curve;
  middleOf(node, v0);
  middleOf(node, v3);
  const extent = node.meshes?.cardExtent?.();
  const [halfWidth, halfHeight] = extent ? [extent.width / 2, extent.height / 2] : [reachOf(node, axes.right, axes, unit), reachOf(node, axes.up, axes, unit)];
  const row = extent ? keyRow(node, node) : null;
  v0.addScaledVector(axes.right, halfWidth).addScaledVector(axes.up, alongSide(row ?? 0, 0, halfHeight));
  v3.addScaledVector(axes.up, halfHeight).addScaledVector(axes.right, extent ? alongSide(halfWidth / 2, 0, halfWidth) : 0);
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
  slots?: EndSlots,
  side?: THREE.Vector3,
): void {
  if (curved && source === target) return loopOf(source, axes, unit, curve);
  const { v0: from, v1, v2, v3: to } = curve;
  linkSpan(source, target, axes, unit, from, to);
  // the crossing of the way to the middle is not where the line should meet the border: bring both ends onto the
  // facing sides, at one place along them, so the line reaches each card straight across its side
  squareEnds(source, target, axes, from, to, slots);
  const chord = from.distanceTo(to);
  if (!curved || chord < 1e-9) {
    v1.lerpVectors(from, to, 1 / 3);
    v2.lerpVectors(from, to, 2 / 3);
    return;
  }
  const handle = style.tension * chord * (0.5 + 0.5 * style.pull);
  straight.subVectors(to, from).divideScalar(chord);
  // both handles leave their card straight across its border, as the arrowhead does: the line and its marker agree at
  // each end. A plain node has no side, so its way out is towards the other end.
  outwardAt(source, from, axes, startWay);
  if (startWay.lengthSq() < 1e-12) startWay.copy(straight);
  outwardAt(target, to, axes, endWay);
  if (endWay.lengthSq() < 1e-12) endWay.copy(straight).negate();
  // a curve whose handles lie on either side of its chord turns one way then the other: an S where it should run straight
  const [ar, au, br, bu] = [from.dot(axes.right), from.dot(axes.up), to.dot(axes.right), to.dot(axes.up)];
  const [alignStart, alignEnd] = oneWay(ar, au, br, bu, startWay.dot(axes.right), startWay.dot(axes.up), endWay.dot(axes.right), endWay.dot(axes.up));
  if (alignStart) startWay.copy(straight);
  if (alignEnd) endWay.copy(straight).negate();
  v1.copy(from).addScaledVector(startWay, handle);
  v2.copy(to).addScaledVector(endWay, handle);
  if (bend !== 0 || twist !== 0) {
    // the middle of a cubic moves by three quarters of what both its handles move; its thirds by two ninths of what they move apart
    // the way it bends: `side`, the way it was found to bend when routed, held in the scene whatever the view; else to
    // the left of its way on the screen
    if (!side || !sideways(side, straight, aside)) leftOf(straight, axes, aside);
    v1.addScaledVector(aside, (4 / 3) * bend + twist / TWIST_REACH);
    v2.addScaledVector(aside, (4 / 3) * bend - twist / TWIST_REACH);
    // a detour sideways must not drag the first stretch back across the card it leaves: keep its handle outside
    middleOf(source, outward).sub(from).negate();
    if (outward.lengthSq() > 1e-12) {
      outward.normalize();
      straight.subVectors(v1, from);
      // at least half of the way out must be away from the card, not merely sideways while curling back over it
      if (straight.dot(outward) <= 0.5 * straight.length()) v1.copy(from).addScaledVector(outward, handle);
    }
  }
}

/** Below this angle between a handle and the chord, a curve that would turn both ways runs straight instead. */
const STRAIGHT_ANGLE = (35 * Math.PI) / 180;

/**
 * Which handles of a cubic from (`ax`, `ay`) to (`bx`, `by`) to lay along its chord, so that it turns one way only:
 * `u` is its way out of its start, `v` its way out of its end (pointing back along the curve), unit vectors on the
 * screen. When the handles lie on either side of the chord the curve has an inflection: both go along the chord (the
 * curve is straight) when they stray little from it, else the one that strays the least does (one bend is left).
 */
export function oneWay(ax: number, ay: number, bx: number, by: number, ux: number, uy: number, vx: number, vy: number): [boolean, boolean] {
  const [cx, cy] = [bx - ax, by - ay];
  const length = Math.hypot(cx, cy);
  if (length < 1e-9) return [false, false];
  const [hx, hy] = [cx / length, cy / length];
  // which side of the chord each handle lies on; a handle along the chord lies on neither
  const [sideU, sideV] = [hx * uy - hy * ux, hx * vy - hy * vx];
  if (Math.abs(sideU) < 1e-6 || Math.abs(sideV) < 1e-6 || sideU * sideV > 0) return [false, false];
  // how far each strays from the way the curve goes: out of its start, and into its end
  const strayU = Math.acos(Math.max(-1, Math.min(1, ux * hx + uy * hy)));
  const strayV = Math.acos(Math.max(-1, Math.min(1, -(vx * hx + vy * hy))));
  if (strayU < STRAIGHT_ANGLE && strayV < STRAIGHT_ANGLE) return [true, true];
  return strayU <= strayV ? [true, false] : [false, true];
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

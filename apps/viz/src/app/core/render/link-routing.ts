import * as THREE from 'three';

import type { GraphNode } from '../graph/graph-node';
import { crossesBox } from '../cluster/segment-box';
import { MAX_ORTHO_POINTS, ORTHO_STUB, type OrthoShape, linkPolyline, linkPorts, linkPortsOn, linkShapes, orthoPoints, type Port, validJoint } from './link-orthogonal';
import { roundCorners, shortestWay } from './link-detour';
import { type Rect, findPath } from './link-pathfind';
import { type Run, laneRibbon, ribbons } from './link-nudge';
import { type CurveStyle, DEFAULT_CURVE, type ScreenAxes, type SpanSide, leftOf, linkCurve, startsOnRow } from './link-span';
import { type EndSlots, spreadLinkSlots } from './link-slots';
import { type Area, type LayerBox, areaOnScreen, leavesArea, wallsAround } from './link-areas';
import { type Crossing, exitPaths } from './link-exits';
import { type Bundles, DEFAULT_BUNDLE, type Gather, type GatheredWay, bundleLinks, bundleWays, carryOver, relaxBundles } from './link-gather';

export { crossesBox };

/**
 * How far aside a link is bent, and in an S, each eased towards where the last routing wants it, or how a right-angled
 * link runs between its ends (see `OrthoShape`), which follows the cards as they move.
 */
export interface Route {
  bend: number;
  target: number;
  twist?: number;
  twistTarget?: number;
  /** How a right-angled link runs: straight, an elbow, or round a middle line (see `linkShapes`). */
  shape?: OrthoShape | null;
  /** The points of a right-angled link in the scene, as last routed: kept while the view turns, until the cards move. */
  points?: THREE.Vector3[];
  /** Where its ends stand on their sides when several links share one. */
  slots?: EndSlots;
  /**
   * The way it bends (`bend`, `twist`), in the scene: to the left of its way on the screen when it was routed, held
   * since, so that a curve between plain nodes stands still in space whatever the view.
   */
  side?: THREE.Vector3;
  /** The way of a gathered link (see `Gather`), in the scene: drawn as it is, in every style, its trunk once per group. */
  gathered?: GatheredWay;
}

export interface RoutedEnds {
  source: GraphNode;
  target: GraphNode;
  /** What relation the link is: only links of the same kind, going the same way, may share a path. */
  relation?: string;
  /** Whether the link is read from its target to its source (a Data Vault's arrows): only links read the same way share a path. */
  flip?: boolean;
  /** The route carrying the places this link takes on the sides of its cards. */
  route?: Route;
  /** A link from a layer of a Data Vault to a table under it, which gathers with the others of its layer to that table. */
  gather?: Gather;
  /** Whether the link meets the others reaching its target when they come close, to run on as one line (see `bundleLinks`). */
  bundle?: boolean;
  /** A link from a layer of a Data Vault to another: it leaves its layer and comes into the other across their borders (see `exitPaths`). */
  crossing?: Crossing;
  /** The box both ends of the link stand in (a layer, a schema): the link keeps in it. */
  box?: LayerBox;
}

/** Beyond this many links routing costs too much: they are drawn as straight as they can be, overlaps and all. */
export const MAX_ROUTED = 4000;
/** Pieces a curve is cut into to tell what it crosses. */
const STEPS = 16;
/** Bends tried on each side before giving up on a clear way. */
const TRIES = 8;
/** Links that go round by a path of their own, at most, so that routing stays quick however many cross something. */
const MAX_DETOURS = 300;
/** How far, in stubs, the room for a detour reaches past the two cards it joins. */
const DETOUR_ROOM = 12;
/** What each turn of a detour costs, in node radii of length, and how many it may have: more would not be drawn whole. */
const DETOUR_TURN = 6;
const MAX_DETOUR_TURNS = 5;
/** Room between the lanes of a ribbon of links, in node radii, and how many lanes apart links may be and still make one. */
/**
 * What a bend costs, as many cards crossed, by the square of how far it strays from the straight way as a share of the
 * length of the link: a small bend round a card costs next to nothing, a wide one much (a fifth of the length is worth
 * a card, a third a cluster): a link goes about straight to its target, it does not sweep round in an arc.
 */
const BEND_COST = 20;
/** A cluster frame in the way costs more than a card: the links keep out of the clusters they do not belong to, if they can at little cost. */
const FRAME_COST = 2;
/** A link leaving the box both its ends stand in costs as much as crossing this many cards. */
const OUTSIDE_COST = 6;
const RIBBON_GAP = 3;
const RIBBON_REACH = 2.5;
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

/** A card as the screen shows it: a rectangle along the axes of the screen. */
interface Box {
  node: GraphNode;
  x: number;
  y: number;
  halfWidth: number;
  halfHeight: number;
  /** How deep it stands across the screen, and how far it reaches that way: a link passing well in front of it, or behind, does not cross it. */
  depth?: number;
  deep?: number;
}

/**
 * Whether a link `depth` deep across the screen passes as deep as `box`, within `margin`: only then may it cross it.
 * A graph laid out in space has its cards and clusters at all depths, many of them before or behind a link where the
 * screen shows them on its way; a flat one has them all at one depth, every one in the way.
 */
export function asDeep(box: { depth?: number; deep?: number }, depth: number, margin: number): boolean {
  return box.depth === undefined || Math.abs(depth - box.depth) <= (box.deep ?? 0) + margin;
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

/** True when the two pieces cross each other, their ends all apart: touching at an end or lying along each other is not. */
const piecesCross = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean => {
  const orient = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  return orient(ax, ay, bx, by, cx, cy) * orient(ax, ay, bx, by, dx, dy) < 0 && orient(cx, cy, dx, dy, ax, ay) * orient(cx, cy, dx, dy, bx, by) < 0;
};

/** How far two axis-aligned pieces run together, end to end not counting: how much they read as one stroke. */
const sharedRun = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number => {
  const flat = Math.abs(ay - by) < 1e-9 && Math.abs(cy - dy) < 1e-9;
  const upright = Math.abs(ax - bx) < 1e-9 && Math.abs(cx - dx) < 1e-9;
  if (flat === upright) return 0;
  const [a0, a1] = flat ? [Math.min(ax, bx), Math.max(ax, bx)] : [Math.min(ay, by), Math.max(ay, by)];
  const [b0, b1] = flat ? [Math.min(cx, dx), Math.max(cx, dx)] : [Math.min(cy, dy), Math.max(cy, dy)];
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
};

/**
 * Whether two axis-aligned pieces run alongside each other, less than `gap` apart across the way they go, over a
 * stretch long enough that their lines would read as one thick stroke rather than two.
 */
const piecesNear = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number, gap: number): boolean => {
  const flat = Math.abs(ay - by) < 1e-9 && Math.abs(cy - dy) < 1e-9;
  const upright = Math.abs(ax - bx) < 1e-9 && Math.abs(cx - dx) < 1e-9;
  if (!flat && !upright) return false;
  const across = flat ? Math.abs(ay - cy) : Math.abs(ax - cx);
  if (across >= gap) return false;
  const [a0, a1] = flat ? [Math.min(ax, bx), Math.max(ax, bx)] : [Math.min(ay, by), Math.max(ay, by)];
  const [b0, b1] = flat ? [Math.min(cx, dx), Math.max(cx, dx)] : [Math.min(cy, dy), Math.max(cy, dy)];
  return Math.min(a1, b1) - Math.max(a0, b0) > gap;
};

/** The pieces of the links routed, in cells of the screen, to tell quickly which ones a piece may cross. */
class PieceGrid {
  private readonly cells = new Map<string, number[]>();

  constructor(private readonly cell: number) {}

  private cover(left: number, bottom: number, right: number, top: number, visit: (key: string) => void): void {
    const [x0, x1, y0, y1] = [Math.floor(left / this.cell), Math.floor(right / this.cell), Math.floor(bottom / this.cell), Math.floor(top / this.cell)];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) visit(`${x},${y}`);
  }

  add(index: number, ax: number, ay: number, bx: number, by: number): void {
    this.cover(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), (key) => {
      const cell = this.cells.get(key);
      if (cell) cell.push(index);
      else this.cells.set(key, [index]);
    });
  }

  near(ax: number, ay: number, bx: number, by: number, into: Set<number>): void {
    this.cover(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), (key) => {
      for (const index of this.cells.get(key) ?? []) into.add(index);
    });
  }
}

/** What a card crossed costs against a link crossed, and what length and turns cost: a card in the way is worst. */
const CARD_COST = 500;
const LINK_COST = 2;
const LENGTH_COST = 0.02;
/** A change of direction costs more than which side of a card is used: a clear elbow beats a bent-over joint. */
const TURN_COST = 3;
/** Room kept between the runs of links that leave or reach the same side of a card, in node radii. */
const PARALLEL_GAP = 3;
/** What two runs closer than that cost, the runs just touching costing the most. */
const CROWD_COST = 14;
/** Room two links of different relations keep between them when they run alongside, in node radii: a line's thickness. */
const NEAR_LINK_GAP = 3;
/** What a run alongside another one, closer than `NEAR_LINK_GAP`, costs: more than a bend, so a link moves aside. */
const NEAR_LINK_COST = 30;
/** What lying on another link costs: they are one stroke, not two side by side. */
const OVERLAP_COST = 60;
/** Links of one kind leaving or reaching the same card may share a spot when it is already the one they want: no cost then. */
const RIDE_SHARE = 0;
/** What a run moving off the row of the key costs, so that the end holding the key only slides when it helps. */
const KEY_SLIDE_COST = 0.2;
/** How many stubs a middle line may run past the card it reaches, to go round a card in the way. */
const JOINT_REACH = 6;
/** How far from its own line a run is tried, at most. */
const SLIDE_TRIES = 4;
/** How evenly the place a card leaves is used. */
const SPREAD_STEPS = 6;
const STUB_REACH = 3;
/** A middle line far from the middle of the way bends the link away from its straight course: that costs. */
const JOINT_ALIGN_COST = 4;
/** How far from the card the early way out is still preferred, in stubs. */
const JOINT_EARLY_REACH = 8;
/** Links leaving the same card stay together: their ways part late, not at the border. */
const JOINT_LATE_COST = 1;
/** What it costs to leave or reach a card by a side other than the one facing the other card. */
const SIDE_COST = 0.5;
/** Leaving by the top or bottom loses the row of the key: a little more than a change of left/right. */
const KEY_SIDE_COST = 0.5;
/** A turn may ride another one only when they lead to the same place; less than a crossed link, so it never adds one. */
const MERGE_BONUS = 0.2;
/** Turning near a companion is worth a little, but not lying on it: an early join never outweighs a shared run. */
const EARLY_JOIN_BONUS = 2;
const SEPARATE_COST = 5;
/** What a link costs for each room it stands off the place kept for it on a card: low enough that neighbours may share it. */
const SLOT_COST = 0.5;
/** What a link costs for each room it runs off the lane kept for it along the card it reaches. */
const LANE_COST = 1;
/** How near the ends of links must be, in card sizes, for them to travel as one bundle. */
const BUNDLE_REACH = 3;
/** How many lanes either side of the way of a companion a link tries, to bundle with it. */
const BUNDLE_LANES = 5;
/** Lanes a card keeps along each side at most, so that a link never runs far from it. */
const LANES = 4;
/** The four borders a card can be left or reached across. */
const SIDES: readonly SpanSide[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

const portA: Port = { at: new THREE.Vector3(), x: 0, y: 0, sx: 0, sy: 0, sided: false, low: 0, high: 0 };
const portB: Port = { at: new THREE.Vector3(), x: 0, y: 0, sx: 0, sy: 0, sided: false, low: 0, high: 0 };

/**
 * How each right-angled link is to run (see `linkShapes`), with as few turns as the cards allow: the ends slid onto a
 * common line when their sides overlap, an elbow when they do not, and otherwise the middle line that crosses the
 * fewest cards and links. The cards are `obstacles`, seen along `axes`; `unit` is the radius of a node. The room kept
 * around links is in scene units, so zooming only changes how big the drawing looks, never the way it is routed.
 * Nothing for a link that meets no card, which is drawn straight.
 */
export function routeShapes(links: readonly RoutedEnds[], obstacles: readonly GraphNode[], axes: ScreenAxes, unit: number, style: CurveStyle = DEFAULT_CURVE): (OrthoShape | null)[] {
  const chosen: (OrthoShape | null)[] = links.map(() => null);
  if (links.length === 0 || links.length > MAX_ROUTED) return chosen;
  const gap = PARALLEL_GAP * unit;
  const stub = ORTHO_STUB * unit;
  // the coordinate of the other card on the axis the middle lines run across, for the link being routed
  let jointFar = 0;
  // whether the link being routed has companions near it: reaching the same card from near ('in'), or leaving the same card for near ones ('out')
  let bundle: 'in' | 'out' | null = null;
  // the box the link being routed keeps in, if any: leaving it costs as much as crossing cards
  let area: Area | null = null;
  const areas = links.map((link) => (link.box ? areaOnScreen(link.box, link.source.z, axes) : null));

  const boxes: Box[] = [];
  for (const node of obstacles) {
    const extent = node.meshes?.cardExtent?.();
    if (!extent || !Number.isFinite(node.x + node.y + node.z)) continue;
    point.set(node.x, node.y, node.z);
    boxes.push({ node, x: point.dot(axes.right), y: point.dot(axes.up), halfWidth: extent.width / 2, halfHeight: extent.height / 2 });
  }
  if (boxes.length === 0) return chosen;
  const sides = boxes.map((box) => 2 * Math.max(box.halfWidth, box.halfHeight)).sort((a, b) => a - b);
  const middle = sides[Math.floor(sides.length / 2)];
  const grid = new Grid(boxes, Math.max(middle * 2, 4 * unit));
  const margin = style.clearance * unit;
  const near = new Set<Box>();
  const own = new Map(boxes.map((box) => [box.node, box] as const));
  const inset = -0.05 * unit;
  /** Only the cards near a corridor can need a line that clears them: no scan of every card per link. */
  const boxesNear = (ax: number, ay: number, bx: number, by: number, pad: number): Box[] => {
    near.clear();
    grid.near(Math.min(ax, bx) - pad, Math.min(ay, by) - pad, Math.max(ax, bx) + pad, Math.max(ay, by) + pad, near);
    return [...near];
  };

  const a = portA;
  const b = portB;
  const xs: number[] = [];
  const ys: number[] = [];
  /** A frame holds the cards of its cluster: a link with an end inside it is not crossing it. */
  const shelters = (box: Box): boolean => {
    if (box.node.meshes?.isFrame !== true) return false;
    const inside = (x: number, y: number): boolean => Math.abs(x - box.x) < box.halfWidth && Math.abs(y - box.y) < box.halfHeight;
    return inside(a.x, a.y) || inside(b.x, b.y);
  };
  const wired = new PieceGrid(Math.max(middle * 1.5, 6 * unit));
  const pieces = new Map<number, { wire: number[]; peer: string; origin: string }>();
  const neighbours = new Set<number>();

  /** The cards the path crosses: any but the two it joins, and those it runs back over. */
  const cardCrossings = (source: GraphNode, target: GraphNode, count: number): number => {
    const crossed = new Set<Box>();
    for (let at = 0; at + 1 < count; at++) {
      near.clear();
      grid.near(
        Math.min(xs[at], xs[at + 1]) - margin,
        Math.min(ys[at], ys[at + 1]) - margin,
        Math.max(xs[at], xs[at + 1]) + margin,
        Math.max(ys[at], ys[at + 1]) + margin,
        near,
      );
      for (const box of near) {
        if (box.node === source || box.node === target || shelters(box)) continue;
        if (crossesBox(xs[at], ys[at], xs[at + 1], ys[at + 1], box, margin)) crossed.add(box);
      }
    }
    // back over the card it leaves or reaches: its ends lie on their borders
    for (const end of [source, target]) {
      const box = own.get(end);
      if (!box || crossed.has(box)) continue;
      for (let at = 0; at + 1 < count; at++) {
        if ((end === source && at === 0) || (end === target && at === count - 2)) continue;
        if (crossesBox(xs[at], ys[at], xs[at + 1], ys[at + 1], box, inset)) {
          crossed.add(box);
          break;
        }
      }
    }
    // a link inside one box never leaves it: as bad as crossing several cards
    if (area) {
      const points = Array.from({ length: count }, (_, at) => ({ x: xs[at], y: ys[at] }));
      if (leavesArea(points, area)) return crossed.size + OUTSIDE_COST;
    }
    return crossed.size;
  };

  /** The coordinate of the line an axis-aligned piece runs on, across the way it goes. */
const lineAt = (ax: number, ay: number, bx: number, by: number): number => (Math.abs(ay - by) < 1e-9 ? ay : ax);

/** The pieces of the links routed before this one that the path crosses, or lies against when they go the same way. */
  const linkCrossings = (count: number, peer: string, origin: string): number => {
    let crossings = 0;
    for (let at = 0; at + 1 < count; at++) {
      neighbours.clear();
      wired.near(xs[at], ys[at], xs[at + 1], ys[at + 1], neighbours);
      for (const index of neighbours) {
        const { wire, peer: other, origin: from } = pieces.get(index)!;
        const companion = other === peer || from === origin;
        for (let piece = 0; piece + 3 < wire.length; piece += 4) {
          const [cx, cy, dx, dy] = [wire[piece], wire[piece + 1], wire[piece + 2], wire[piece + 3]];
          if (piecesCross(xs[at], ys[at], xs[at + 1], ys[at + 1], cx, cy, dx, dy)) crossings++;
          else {
            const run = sharedRun(xs[at], ys[at], xs[at + 1], ys[at + 1], cx, cy, dx, dy);
            // companions may share a bend, but every run keeps a lane of its own
            const share = companion && at < count - 2 ? 0.1 : 1;
            // the longer two runs read as one, the more it costs to leave them lying on top of each other
            const weight = 1 + Math.min(4, run / (40 * unit));
            if (run > 1e-6 && Math.abs(lineAt(cx, cy, dx, dy) - lineAt(xs[at], ys[at], xs[at + 1], ys[at + 1])) < 1e-6) crossings += OVERLAP_COST * share * weight;
            else if (piecesNear(xs[at], ys[at], xs[at + 1], ys[at + 1], cx, cy, dx, dy, NEAR_LINK_GAP * unit)) crossings += NEAR_LINK_COST * share * weight;
          }
        }
      }
    }
    return crossings;
  };

  const lengthOf = (count: number): number => {
    let length = 0;
    for (let at = 0; at + 1 < count; at++) length += Math.hypot(xs[at + 1] - xs[at], ys[at + 1] - ys[at]);
    return length;
  };

  /** The line a run along a side of a card stands on, after its port slid. */
  const alongOf = (port: Port): number => (Math.abs(port.sx) > 0.5 ? port.y : port.x);
  /** Which side of which card a run leaves or reaches: links on the same one are kept apart. */
  const sideKey = (node: GraphNode, port: Port): string | null => (port.sided ? `${node.id}\u0000${Math.abs(port.sx) > 0.5 ? `h${Math.sign(port.sx)}` : `v${Math.sign(port.sy)}`}` : null);
  /** Links ride together only when they are the same relation and go the same way. */
  const peerOf = (link: RoutedEnds): string => `${link.relation ?? ''}\u0000${link.target.id}`;
  const originOf = (link: RoutedEnds): string => `${link.relation ?? ''}\u0000${link.source.id}`;
  /** Lines already taken on each side of a card, with both ends of the link that took them. */
  const taken = new Map<string, { line: number; peer: string; origin: string }[]>();
  const crowd = (node: GraphNode, port: Port, slide: number, gap: number, peer: string, origin: string, leaving: boolean): number => {
    const key = sideKey(node, port);
    if (key === null) return 0;
    const line = alongOf(port) + slide;
    let cost = 0;
    for (const used of taken.get(key) ?? []) {
      const distance = Math.abs(used.line - line);
      const room = gap * STUB_REACH;
      if (distance >= room) continue;
      // links leaving the same card or going to the same one share a corridor, but each keeps a lane of its own
      const share = used.peer === peer || (leaving && used.origin === origin) ? RIDE_SHARE : 1;
      // the reward keeps going past the least gap so a line uses all the room it has
      cost += CROWD_COST * (1 - distance / room) * share;
    }
    return cost;
  };
  const record = (node: GraphNode, port: Port, slide: number, peer: string, origin: string): void => {
    const key = sideKey(node, port);
    if (key === null) return;
    taken.set(key, [...(taken.get(key) ?? []), { line: alongOf(port) + slide, peer, origin }]);
  };
  /** The axis a middle line runs across, shared by all the links leaving a side of their cards the same way. */
  const jointKey = (port: Port): string => (Math.abs(port.sx) > 0.5 ? `x${Math.sign(port.sx)}` : `y${Math.sign(port.sy)}`);
  /** Middle lines already taken, with both ends of the link that took them. */
  const joints = new Map<string, { line: number; peer: string; origin: string }[]>();
  /**
   * A middle line close to the card crowds its border; links to the same card join it early, while links leaving the
   * same card keep their common way until late. `joining` is false while the kind of the link is settled.
   */
  /** How much of a way already taken to the same card this shape rides, 0 to 1. */
  const joinedShare = (port: Port, shape: OrthoShape, peer: string, origin = ''): number => {
    if (shape.kind !== 'joint' || !Number.isFinite(shape.joint)) return 0;
    const early = stub * JOINT_EARLY_REACH;
    let best = 0;
    for (const used of joints.get(jointKey(port)) ?? []) {
      if (used.peer !== peer && used.origin !== origin) continue;
      const distance = Math.abs(used.line - shape.joint);
      if (distance < early) best = Math.max(best, 1 - distance / early);
    }
    return best;
  };
  const jointCost = (port: Port, shape: OrthoShape, peer: string, origin: string, joining: boolean): number => {
    if (shape.kind !== 'joint' || !Number.isFinite(shape.joint)) return 0;
    const early = stub * JOINT_EARLY_REACH;
    const takenWays = joints.get(jointKey(port)) ?? [];
    const shared = joinedShare(port, shape, peer, origin);
    if (joining && shared > 0) return -MERGE_BONUS * shared;
    let cost = 0;
    if (joining) {
      for (const used of takenWays) {
        const distance = Math.abs(used.line - shape.joint);
        if (distance < early) cost += SEPARATE_COST * (1 - distance / early);
      }
    }
    // the middle line runs across the way out of the card, not along the side the port slid on
    const exit = Math.abs(port.sx) > 0.5 ? port.x : port.y;
    const direction = Math.sign(Math.abs(port.sx) > 0.5 ? port.sx : port.sy) || 1;
    const away = Math.max(0, (shape.joint - exit) * direction);
    // prefer the middle of the way: a turn near an end makes the link bow away from its straight course
    // the links of a bundle keep together where their ends are close, and turn where their ends part: links that reach
    // one card turn near their starts, links that leave one turn near their targets
    const middle = bundle === 'in' ? exit + direction * stub : bundle === 'out' ? jointFar - direction * stub : (exit + jointFar) / 2;
    const span = Math.max(unit, Math.abs(jointFar - exit));
    cost += JOINT_ALIGN_COST * Math.min(1, Math.abs(shape.joint - middle) / span);
    // companions from the same card share the first run: split as far from it as the cards allow
    if (joining && takenWays.some((used) => used.origin === origin)) cost -= JOINT_LATE_COST * (Math.min(away, early) / early);
    return cost;
  };

  /**
   * The middle lines that run just past the cards near the way: a card in the path is gone round with the same two
   * bends, on either of its sides, taking the room it needs past the ends when it stands off the straight run.
   */
  const edgeJoints = (link: RoutedEnds): OrthoShape[] => {
    const outward = Math.abs(a.sx) > 0.5;
    const exit = outward ? a.x : a.y;
    const far = outward ? b.x : b.y;
    const direction = Math.sign(outward ? a.sx : a.sy) || 1;
    const [lowEnd, highEnd] = [Math.min(exit, far), Math.max(exit, far)];
    // a line may run this far past the card it reaches to go round one in the way, and no further
    const last = direction > 0 ? highEnd + stub : lowEnd - stub;
    const sameWay = outward === (Math.abs(b.sx) > 0.5);
    const beside = Math.sign(outward ? b.sx : b.sy);
    const shapes: OrthoShape[] = [];
    for (const box of boxesNear(a.x, a.y, b.x, b.y, stub * 2 + margin + middle)) {
      if (box.node === link.source || box.node === link.target || shelters(box)) continue;
      const [edgeA, edgeB] = outward ? [box.x - box.halfWidth - margin - 1e-3, box.x + box.halfWidth + margin + 1e-3] : [box.y - box.halfHeight - margin - 1e-3, box.y + box.halfHeight + margin + 1e-3];
      for (const line of [edgeA, edgeB]) {
        if ((line - exit) * direction < stub - 1e-9) continue;
        if (sameWay && (line - far) * beside < stub - 1e-9) continue;
        const past = (line - last) * direction;
        if (past > JOINT_REACH * stub) continue;
        shapes.push({ kind: 'joint', slideA: 0, slideB: 0, joint: line, stub, reach: Math.max(0, past) });
      }
    }
    return shapes;
  };

  // Where each link is best left and reached on its cards. A start that is not on the row of a key may slide as well
  // as an end. Placed as near the height they come from as the side allows, so that they are as straight as they can
  // be, and in the order of the other ends, kept apart: whichever link is routed first then never takes the place
  // another needs, which no link routed later can undo.
  const arrivals = new Map<number, number>();
  const departures = new Map<number, number>();
  const keyed = new Set<number>();
  const lanes = new Map<number, number>();
  type Meeting = { index: number; from: number; order: number; start: number; low: number; high: number; into: Map<number, number>; lane: boolean };
  const meetings = new Map<string, Meeting[]>();
  const meet = (key: string, index: number, port: Port, other: Port, into: Map<number, number>, lane = false): void => {
    // along a top or bottom side, the nearer a start from the right is in height, the further right it is reached, and
    // the other way round from the left: the farthest start takes the place farthest from where the others come from
    const across = Math.abs(port.sx) > 0.5;
    const from = across ? 0 : Math.sign(other.x - port.x) || 1;
    meetings.set(key, [...(meetings.get(key) ?? []), { index, from, order: across ? other.y : -port.sy * from * other.y, start: across ? other.y : other.x, low: port.low, high: port.high, into, lane: lane && !across }]);
  };
  links.forEach((link, index) => {
    linkPorts(link.source, link.target, axes, unit, a, b);
    if (link.source === link.target || !a.sided || !b.sided) return;
    meet(sideKey(link.target, b)!, index, b, a, arrivals, true);
    if (startsOnRow(link.source, link.target)) keyed.add(index);
    else meet(sideKey(link.source, a)!, index, a, b, departures);
  });
  for (const group of meetings.values()) {
    if (group.length < 2) continue;
    group.sort((p, q) => p.from - q.from || p.order - q.order || p.index - q.index);
    const { low, high } = group[0];
    const spacing = Math.min(gap, (high - low) / (group.length - 1));
    const places = group.map(({ start }) => Math.min(Math.max(start, low), high));
    for (let rank = 1; rank < places.length; rank++) places[rank] = Math.max(places[rank], places[rank - 1] + spacing);
    places[places.length - 1] = Math.min(places[places.length - 1], high);
    for (let rank = places.length - 2; rank >= 0; rank--) places[rank] = Math.min(places[rank], places[rank + 1] - spacing);
    group.forEach(({ index, into }, rank) => into.set(index, places[rank]));
    // links that come to a top or bottom side from the same way turn one inside the other, the farthest start running
    // the furthest out, so that their last runs lie side by side instead of on one another
    for (const way of new Set(group.map(({ from }) => from))) {
      const nested = group.filter(({ from, lane }) => from === way && lane);
      nested.forEach(({ index }, rank) => lanes.set(index, Math.min(nested.length - 1 - rank, LANES) * gap));
    }
  }

  // Links of one relation that reach one card from near each other, or leave one card for near ones: the way of a
  // bundle, which the router keeps together and parts where the ends do.
  const bundles = new Map<number, 'in' | 'out'>();
  {
    const ends = links.map((link) => {
      linkPorts(link.source, link.target, axes, unit, a, b);
      return { link, from: { x: a.x, y: a.y }, to: { x: b.x, y: b.y } };
    });
    const near = (p: { x: number; y: number }, q: { x: number; y: number }): boolean => Math.hypot(p.x - q.x, p.y - q.y) <= BUNDLE_REACH * middle;
    ends.forEach((one, index) => {
      if (one.link.source === one.link.target) return;
      const [into, out] = [ends.some((other) => other !== one && other.link.target === one.link.target && other.link.relation === one.link.relation && near(other.from, one.from)), ends.some((other) => other !== one && other.link.source === one.link.source && other.link.relation === one.link.relation && near(other.to, one.to))];
      if (into) bundles.set(index, 'in');
      else if (out) bundles.set(index, 'out');
    });
  }

  /**
   * The middle lines of the links of its kind already routed, and the lanes beside them: a link rides their way, as
   * close as the room between runs allows, rather than turning anywhere else. A bundle needs the lanes: lying on the
   * very line of another costs more than a turn elsewhere, so only the lanes beside it can gather the links.
   */
  const companionJoints = (link: RoutedEnds): OrthoShape[] => {
    const shapes: OrthoShape[] = [];
    const seen = new Set<number>();
    for (const used of joints.get(jointKey(a)) ?? []) {
      if (used.peer !== peerOf(link) && used.origin !== originOf(link)) continue;
      for (let lane = 0; lane <= BUNDLE_LANES; lane++) {
        for (const sign of lane === 0 ? [0] : [1, -1]) {
          const line = used.line + sign * lane * gap;
          const key = Math.round(line * 1e6);
          if (seen.has(key) || !validJoint(a, b, line, stub)) continue;
          seen.add(key);
          shapes.push({ kind: 'joint', slideA: 0, slideB: 0, joint: line, stub });
        }
      }
    }
    return shapes;
  };

  links.forEach((link, index) => {
    linkPorts(link.source, link.target, axes, unit, a, b);
    if (link.source === link.target || !a.sided || !b.sided) return;
    jointFar = Math.abs(a.sx) > 0.5 ? b.x : b.y;
    bundle = bundles.get(index) ?? null;
    area = areas[index];
    // it leaves across one side and reaches the card across the other: only then has its last run a lane of its own
    const turnsAcross = Math.abs(a.sx) > 0.5 !== Math.abs(b.sx) > 0.5;
    const naturalFrom: SpanSide = { x: Math.sign(a.sx), y: Math.sign(a.sy) };
    const naturalTo: SpanSide = { x: Math.sign(b.sx), y: Math.sign(b.sy) };
    const shapes = linkShapes(a, b, unit, stub);
    // a middle line just past a card in the way goes round it with the same two bends: offer it to the router
    shapes.push(...edgeJoints(link));
    // the way already taken by the links going to the same card: ride it as soon as this link can reach it
    shapes.push(...companionJoints(link));
    // the way it runs is settled first: keeping runs apart may only slide ports, never add a bend
    let base: OrthoShape | null = null;
    let baseCost = Infinity;
    for (const shape of shapes) {
      const count = orthoPoints(xs, ys, a, b, unit, shape);
      const score = CARD_COST * cardCrossings(link.source, link.target, count) + LINK_COST * linkCrossings(count, peerOf(link), originOf(link)) + LENGTH_COST * lengthOf(count) + TURN_COST * (count - 2) + jointCost(a, shape, peerOf(link), originOf(link), false);
      if (score < baseCost) [base, baseCost] = [shape, score];
    }
    if (!base) return;
    // every candidate of the chosen kind has the same number of points: only where they turn may vary. A link to a
    // card whose way is already taken may add a bend to join it early, which a straight run can never do
    const family = shapes.filter((shape) => shape.kind === base!.kind || (base!.kind === 'straight' && shape.kind === 'joint' && joinedShare(a, shape, peerOf(link)) > 0));
    if (base.kind === 'straight') {
      // a straight link can meet any height both sides allow: try the lines clear of the runs already placed
      const [low, high] = [Math.max(a.low, b.low), Math.min(a.high, b.high)];
      const own = alongOf(a) + base.slideA;
      const lines = new Set<number>([own, low, high]);
      // the ends of the room and the places between them: a run can take the outermost line if it is free
      for (let step = 1; step < SPREAD_STEPS; step++) lines.add(low + ((high - low) * step) / SPREAD_STEPS);
      // just clear of a card in the way: a straight link can slide there without gaining a bend
      for (const box of (Math.abs(a.sx) > 0.5 ? boxesNear(a.x, low, b.x, high, margin) : boxesNear(low, a.y, high, b.y, margin))) {
        if (box.node === link.source || box.node === link.target || shelters(box)) continue;
        const [edgeA, edgeB] = Math.abs(a.sx) > 0.5 ? [box.y - box.halfHeight - margin - 1e-3, box.y + box.halfHeight + margin + 1e-3] : [box.x - box.halfWidth - margin - 1e-3, box.x + box.halfWidth + margin + 1e-3];
        for (const line of [edgeA, edgeB]) if (line >= low - 1e-9 && line <= high + 1e-9) lines.add(line);
      }
      for (const key of [sideKey(link.source, a), sideKey(link.target, b)]) {
        if (key === null) continue;
        for (const used of taken.get(key) ?? []) {
          // the line the earlier link to this card uses: ride it instead of stopping beside it
          if (used.peer === peerOf(link) && used.line >= low - 1e-9 && used.line <= high + 1e-9) lines.add(used.line);
          for (const sign of [1, -1]) {
            for (let step = 1; step <= SLIDE_TRIES; step++) {
              const line = used.line + sign * step * gap;
              if (line >= low - 1e-9 && line <= high + 1e-9) lines.add(line);
            }
          }
        }
      }
      for (const sign of [1, -1]) {
        for (let step = 1; step <= SLIDE_TRIES; step++) {
          const line = own + sign * step * gap;
          if (line >= low - 1e-9 && line <= high + 1e-9) lines.add(line);
        }
      }
      for (const slot of [arrivals.get(index), departures.get(index)]) if (slot !== undefined && slot >= low - 1e-9 && slot <= high + 1e-9) lines.add(slot);
      for (const line of lines) {
        if (Math.abs(line - own) < 1e-9) continue;
        family.push({ kind: 'straight', slideA: line - alongOf(a), slideB: line - alongOf(b), joint: NaN });
      }
    } else {
      // the row of the key at the start matters, the row reached at the target does not: let it slide along the side
      const [low, high] = [b.low, b.high];
      const own = alongOf(b);
      const lines = new Set<number>([own, low, high]);
      for (let step = 1; step <= SLIDE_TRIES; step++) {
        for (const sign of [1, -1]) {
          const line = own + sign * step * gap;
          if (line >= low - 1e-9 && line <= high + 1e-9) lines.add(line);
        }
      }
      for (const box of (Math.abs(b.sx) > 0.5 ? boxesNear(b.x, low, a.x, high, margin) : boxesNear(low, b.y, high, a.y, margin))) {
        if (box.node === link.source || box.node === link.target || shelters(box)) continue;
        const [edgeA, edgeB] = Math.abs(b.sx) > 0.5 ? [box.y - box.halfHeight - margin - 1e-3, box.y + box.halfHeight + margin + 1e-3] : [box.x - box.halfWidth - margin - 1e-3, box.x + box.halfWidth + margin + 1e-3];
        for (const line of [edgeA, edgeB]) if (line >= low - 1e-9 && line <= high + 1e-9) lines.add(line);
      }
      const key = sideKey(link.target, b);
      for (const used of key === null ? [] : taken.get(key) ?? []) {
        // the very line another link to this card uses: joining it is the shared approach
        if (used.peer === peerOf(link) && used.line >= low - 1e-9 && used.line <= high + 1e-9) lines.add(used.line);
        for (const sign of [1, -1]) {
          const line = used.line + sign * gap;
          if (line >= low - 1e-9 && line <= high + 1e-9) lines.add(line);
        }
      }
      for (const line of lines) {
        const slide = line - own;
        if (Math.abs(slide) < 1e-9) continue;
        family.push({ ...base, slideB: slide });
      }
      // every way the link may turn, leaving and reaching the places kept for it: its turn does not depend on where it lands
      const [arrival, departure] = [arrivals.get(index), departures.get(index)];
      const slides = [[0, 0]];
      if (arrival !== undefined) slides.push([0, arrival - own]);
      if (departure !== undefined) slides.push([departure - alongOf(a), 0]);
      if (arrival !== undefined && departure !== undefined) slides.push([departure - alongOf(a), arrival - own]);
      for (const shape of family.filter(({ slideA, slideB }) => slideA === 0 && slideB === 0)) {
        for (const [slideA, slideB] of slides) if (slideA !== 0 || slideB !== 0) family.push({ ...shape, slideA, slideB });
      }
      // and, when it turns to reach the side across its way, in the lane kept for it
      const lane = lanes.get(index);
      if (lane !== undefined && lane > 0 && turnsAcross) for (const shape of family.filter(({ kind, depth }) => kind === 'joint' && depth === undefined)) family.push({ ...shape, depth: lane });
    }
    // a link to this card may already have taken a line on its border: riding that line joins the common way
    const arrivalKey = sideKey(link.target, b);
    const sharedArrival = (shape: OrthoShape): number => {
      const line = alongOf(b) + shape.slideB;
      let best = 0;
      for (const used of arrivalKey === null ? [] : taken.get(arrivalKey) ?? []) {
        if (used.peer !== peerOf(link)) continue;
        const distance = Math.abs(used.line - line);
        if (distance < gap * STUB_REACH) best = Math.max(best, 1 - distance / (gap * STUB_REACH));
      }
      return best;
    };
    let [best, cost] = [null as OrthoShape | null, Infinity];
    for (const shape of family) {
      const count = orthoPoints(xs, ys, a, b, unit, shape);
      const cards = cardCrossings(link.source, link.target, count);
      const crossings = linkCrossings(count, peerOf(link), originOf(link));
      const joined = Math.max(joinedShare(a, shape, peerOf(link), originOf(link)), sharedArrival(shape));
      const score = CARD_COST * cards
        + LINK_COST * crossings
        + LENGTH_COST * lengthOf(count)
        + TURN_COST * (count - 2)
        + crowd(link.source, a, shape.slideA, gap, peerOf(link), originOf(link), true)
        + crowd(link.target, b, shape.slideB, gap, peerOf(link), originOf(link), false)
        + jointCost(a, shape, peerOf(link), originOf(link), true)
        + (keyed.has(index) ? (KEY_SLIDE_COST * Math.abs(shape.slideA)) / gap : 0)
        + (arrivals.has(index) ? (SLOT_COST * Math.abs(alongOf(b) + shape.slideB - arrivals.get(index)!)) / gap : 0)
        + (departures.has(index) ? (SLOT_COST * Math.abs(alongOf(a) + shape.slideA - departures.get(index)!)) / gap : 0)
        + (lanes.has(index) && turnsAcross && shape.kind === 'joint' ? (LANE_COST * Math.abs((shape.depth ?? 0) - lanes.get(index)!)) / gap : 0)
        // a common way is only allowed when it is clear: this pays for the bends of an early join
        - (cards === 0 && crossings === 0 ? EARLY_JOIN_BONUS * joined : 0);
      if (score < cost) [best, cost] = [shape, score];
    }
    if (!best) return;

    // a card in the way is worse than a bent link: try the other borders before accepting that crossing
    if (cardCrossings(link.source, link.target, orthoPoints(xs, ys, a, b, unit, best)) > 0) {
      let otherCost = cost;
      let otherSides: { from: SpanSide; to: SpanSide } | null = null;
      const sideCost = (side: SpanSide, natural: SpanSide, source: boolean): number => {
        const away = side.x !== natural.x || side.y !== natural.y ? SIDE_COST : 0;
        return away + (source && side.x === 0 ? KEY_SIDE_COST : 0);
      };
      for (const from of SIDES) {
        for (const to of SIDES) {
          if (from.x === naturalFrom.x && from.y === naturalFrom.y && to.x === naturalTo.x && to.y === naturalTo.y) continue;
          linkPortsOn(link.source, link.target, axes, unit, from, to, a, b);
          const penalty = sideCost(from, naturalFrom, true) + sideCost(to, naturalTo, false);
          const options = linkShapes(a, b, unit, stub);
          options.push(...edgeJoints(link));
          options.push(...companionJoints(link));
          for (const shape of options) {
            const count = orthoPoints(xs, ys, a, b, unit, shape);
            const score = CARD_COST * cardCrossings(link.source, link.target, count)
              + LINK_COST * linkCrossings(count, peerOf(link), originOf(link))
              + LENGTH_COST * lengthOf(count)
              + TURN_COST * (count - 2)
              + penalty
              + jointCost(a, shape, peerOf(link), originOf(link), true);
            if (score < otherCost) {
              otherCost = score;
              best = { ...shape, fromSide: from, toSide: to };
              otherSides = { from, to };
            }
          }
        }
      }
      linkPortsOn(link.source, link.target, axes, unit, otherSides?.from ?? naturalFrom, otherSides?.to ?? naturalTo, a, b);
    }

    chosen[index] = best;
    record(link.source, a, best.slideA, peerOf(link), originOf(link));
    record(link.target, b, best.slideB, peerOf(link), originOf(link));
    if (best.kind === 'joint' && Number.isFinite(best.joint)) {
      const key = jointKey(a);
      joints.set(key, [...(joints.get(key) ?? []), { line: best.joint, peer: peerOf(link), origin: originOf(link) }]);
    }
    const count = orthoPoints(xs, ys, a, b, unit, best);
    const wire: number[] = [];
    for (let at = 0; at + 1 < count; at++) {
      wire.push(xs[at], ys[at], xs[at + 1], ys[at + 1]);
      wired.add(index, xs[at], ys[at], xs[at + 1], ys[at + 1]);
    }
    pieces.set(index, { wire, peer: peerOf(link), origin: originOf(link) });
  });

  const portsOf = (link: RoutedEnds, shape: OrthoShape): void => {
    if (shape.fromSide && shape.toSide) linkPortsOn(link.source, link.target, axes, unit, shape.fromSide, shape.toSide, a, b);
    else linkPorts(link.source, link.target, axes, unit, a, b);
  };

  // A link that still crosses a card or a cluster after all the two-bend ways were tried goes round by a path of as many
  // turns as it needs, found on the grid the borders of everything in the way make: nothing is crossed when one exists.
  {
    let tried = 0;
    for (let index = 0; index < links.length && tried < MAX_DETOURS; index++) {
      const [link, shape] = [links[index], chosen[index]];
      area = areas[index];
      if (!shape || link.source === link.target) continue;
      portsOf(link, shape);
      if (!a.sided || !b.sided || cardCrossings(link.source, link.target, orthoPoints(xs, ys, a, b, unit, shape)) === 0) continue;
      tried++;
      const [low, high] = [Math.min(a.x, b.x) - DETOUR_ROOM * stub, Math.max(a.x, b.x) + DETOUR_ROOM * stub];
      const [bottom, top] = [Math.min(a.y, b.y) - DETOUR_ROOM * stub, Math.max(a.y, b.y) + DETOUR_ROOM * stub];
      // a link inside one box goes round inside it
      const rects: Rect[] = area ? wallsAround(area) : [];
      for (const box of boxesNear(low, bottom, high, top, 0)) {
        if (shelters(box)) continue;
        // the two cards it joins are in the way only where the path would go back over them
        const room = box.node === link.source || box.node === link.target ? 0 : margin;
        rects.push({ x0: box.x - box.halfWidth - room, y0: box.y - box.halfHeight - room, x1: box.x + box.halfWidth + room, y1: box.y + box.halfHeight + room });
      }
      // it never leaves the drawing of the two cards it joins, a stub past them: an arrow far outside is worse than a crossing
      const [ends, far] = [[own.get(link.source), own.get(link.target)].filter((box): box is Box => box !== undefined), 1e9];
      if (ends.length === 2) {
        const room = { x0: Math.min(...ends.map((box) => box.x - box.halfWidth)) - stub, x1: Math.max(...ends.map((box) => box.x + box.halfWidth)) + stub, y0: Math.min(...ends.map((box) => box.y - box.halfHeight)) - stub, y1: Math.max(...ends.map((box) => box.y + box.halfHeight)) + stub };
        rects.push({ x0: -far, y0: -far, x1: room.x0, y1: far }, { x0: room.x1, y0: -far, x1: far, y1: far }, { x0: room.x0, y0: -far, x1: room.x1, y1: room.y0 }, { x0: room.x0, y0: room.y1, x1: room.x1, y1: far });
      }
      const way = findPath({ x: a.x, y: a.y, sx: Math.sign(a.sx), sy: Math.sign(a.sy) }, { x: b.x, y: b.y, sx: Math.sign(b.sx), sy: Math.sign(b.sy) }, rects, stub, DETOUR_TURN * unit, MAX_DETOUR_TURNS);
      if (!way || way.xs.length < 2) continue;
      const via: number[] = [];
      for (let at = 0; at < way.xs.length; at++) via.push(way.xs[at], way.ys[at]);
      chosen[index] = { kind: 'route', slideA: 0, slideB: 0, joint: NaN, via, ...(shape.fromSide && shape.toSide ? { fromSide: shape.fromSide, toSide: shape.toSide } : {}) };
    }
  }

  // Ribbons: links whose middle lines follow one corridor run side by side, evenly spaced, in the order that crosses
  // the fewest links. A ribbon whose lanes would meet a card, or leave the room the stubs keep, stays as it was.
  const runs: Run[] = [];
  links.forEach((link, index) => {
    const shape = chosen[index];
    if (!shape || shape.kind !== 'joint' || !Number.isFinite(shape.joint) || shape.depth !== undefined) return;
    portsOf(link, shape);
    if (!a.sided || !b.sided || Math.abs(a.sx) > 0.5 !== Math.abs(b.sx) > 0.5) return;
    const out = Math.abs(a.sx) > 0.5;
    runs.push({
      index,
      line: shape.joint,
      sa: out ? a.x : a.y,
      ca: (out ? a.y : a.x) + shape.slideA,
      sb: out ? b.x : b.y,
      cb: (out ? b.y : b.x) + shape.slideB,
    });
  });
  for (const group of ribbons(runs, RIBBON_REACH * RIBBON_GAP * unit)) {
    const lines = laneRibbon(group, RIBBON_GAP * unit, (run, line) => {
      const link = links[run.index];
      area = areas[run.index];
      const shape = chosen[run.index]!;
      portsOf(link, shape);
      if (!validJoint(a, b, line, shape.stub ?? stub)) return false;
      const before = orthoPoints(xs, ys, a, b, unit, shape);
      const crossed = cardCrossings(link.source, link.target, before);
      const after = orthoPoints(xs, ys, a, b, unit, { ...shape, joint: line, reach: 0 });
      return cardCrossings(link.source, link.target, after) <= crossed;
    });
    if (lines) for (const [index, line] of lines) chosen[index] = { ...chosen[index]!, joint: line, reach: 0 };
  }
  return chosen;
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

/**
 * How long the trees may settle each frame, in milliseconds: many links and cards take more than a frame for one step,
 * which then goes on over the next frames; the view keeps turning smoothly meanwhile.
 */
const SETTLE_MS_PER_FRAME = 6;
/** How long the ways round what is in their way may be looked for each frame, in milliseconds. */
const DETOUR_MS_PER_FRAME = 6;
/** Least time between two drawings of the trees while they settle. */
const DRAW_EVERY_MS = 100;
/** A way of a link of its own, through `points` from its source to its target, drawn as the ways of the trees are: one piece, its gradient along it. */
function wayOf(points: THREE.Vector3[], id: string): GatheredWay {
  let length = 0;
  for (let at = 1; at < points.length; at++) length += points[at].distanceTo(points[at - 1]);
  return { points, group: id, common: 'end', pieces: [{ id, to: length }], span: length };
}

/** Scratch for the way of a link, from its source to its target. */
const way = new THREE.Vector3();
/** Least time between two routings while the cards move or the view turns. */
const ROUTE_EVERY_MS = 150;
/** Share of the way to its new bend a link goes each frame: it moves aside smoothly rather than jumping. */
const EASE = 0.2;
/** Scratch for lifting a freshly routed link into the scene; the result is kept on its route. */
const routed: THREE.Vector3[] = Array.from({ length: MAX_ORTHO_POINTS }, () => new THREE.Vector3());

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
  /** The trees of links being settled, a step each frame, until they are cold (see `relaxBundles`). */
  private bundles: Bundles | null = null;
  /** The ways of the links from a layer to another (see `exitPaths`), and the links they were worked out for. */
  private exits: readonly (GatheredWay | null)[] = [];
  private routed: readonly (RoutedEnds & { route: Route })[] = [];
  /** When the trees were last drawn. */
  private drawn = -Infinity;
  /** The ways of the links round what is in their way, when they have one (see `routeBends`). */
  private detours: readonly (GatheredWay | null)[] = [];
  /** The links whose ways round are still to be looked for, over the next frames. */
  private pending: number[] = [];
  /** Whether a link joins a card, which turns to face the camera: the links are then routed again as the view turns. */
  private facing = false;
  /** Whether the graph lies in a plane, seen face on (see `set`). */
  private flat = true;

  /**
   * Replaces the links routed, around `obstacles`, curved by `style`; `unit` is the radius of a node. `flat`: the
   * graph lies in a plane (a data model, a Data Vault), its cards seen face on: its links are routed again as the view
   * turns. Laid out in space, a graph is turned round and round: its links keep their ways in the scene, their ends
   * alone following the cards as they turn to the camera, and nothing is routed again for a turn of the view.
   */
  set(links: readonly (RoutedEnds & { route: Route })[], obstacles: readonly GraphNode[], unit: number, style: CurveStyle = DEFAULT_CURVE, flat = true): void {
    this.links = links;
    this.flat = flat;
    // the ways round worked out, or waiting, were for the links routed before: the next routing works them out anew
    this.pending = [];
    this.detours = [];
    this.facing = links.some(({ source, target }) => [source, target].some((node) => (node.meshes?.cardExtent?.()?.width ?? 0) > 0));
    this.obstacles = obstacles;
    this.unit = unit;
    this.style = style;
    this.dirty = true;
  }

  update(axes: ScreenAxes, now: number): void {
    const { links } = this;
    if (links.length === 0) return;
    const signature = layoutSignature(this.obstacles);
    // right-angled links keep the way they were routed while the view turns: recomputing them on every rotation makes
    // the whole drawing jump, and is the main cost of orbiting a data model laid out in space
    // and curves between cards only: a card turns to face the camera, a link meets it on the side facing it. Between
    // plain nodes, a curve holds the way it bends in the scene: it stands still whatever the view, and is not routed again
    const turned = !this.style.orthogonal && this.facing && this.flat && axesMoved(axes, this.axes);
    const changed = this.dirty || Math.abs(signature - this.signature) > 1e-6 * Math.max(1, Math.abs(signature)) || turned;
    // new links (another view, a repaint) are routed at once; moves and turns, at most so often
    if (changed && (this.dirty || now - this.last >= ROUTE_EVERY_MS)) {
      if (this.style.orthogonal) {
        const shapes = routeShapes(links, this.obstacles, axes, this.unit, this.style);
        links.forEach(({ source, target, route }, index) => {
          route.shape = shapes[index];
          route.bend = route.target = route.twist = route.twistTarget = 0;
          // hold the way in the scene: a view turned later keeps these very points, so the arrows do not move
          const count = linkPolyline(routed, source, target, axes, this.unit, route.shape);
          route.points = routed.slice(0, count).map((point) => point.clone());
        });
      } else {
        const slots = spreadLinkSlots(links, axes, this.unit);
        links.forEach(({ route }, index) => {
          route.slots = slots[index];
        });
        const twists = new Float64Array(links.length);
        // a link with something in its way goes round it by the shortest way, turning only where it must
        const detours: Detours = { ways: [], deadline: performance.now() + DETOUR_MS_PER_FRAME, pending: [] };
        const bends = routeBends(links, this.obstacles, axes, this.unit, this.style, twists, detours);
        this.detours = detours.ways.map((points, index) => (points && points.length >= 2 ? wayOf(points, `detour\u0000${index}`) : null));
        // the links not looked at in time get their ways over the next frames, bent meanwhile
        this.pending = detours.pending;
        links.forEach(({ source, target, route }, index) => {
          route.target = bends[index];
          route.twistTarget = twists[index];
          route.shape = null;
          // the way it bends, as the view shows it now, held in the scene from now on
          way.set(target.x - source.x, target.y - source.y, target.z - source.z);
          if (way.lengthSq() > 1e-12) route.side = leftOf(way.normalize(), axes, route.side ?? new THREE.Vector3()).clone();
        });
      }
      // the links reaching one table meet where they come close, in trees settled from here on, frame after frame
      // the links from a layer to another leave it across its border, and come into the other the same way
      this.exits = exitPaths(links, this.obstacles, axes, this.unit, this.style.orthogonal, this.style.clearance);
      this.routed = links;
      const previous = this.bundles;
      this.bundles = bundleLinks(links, this.obstacles, axes, this.unit, this.style.orthogonal, this.style.clearance, (this.style.bundle ?? DEFAULT_BUNDLE) * this.unit);
      // the trees go on from the shapes they had, following the cards that moved and the view that turned, rather than
      // starting over at every move
      carryOver(this.bundles, previous);
      this.drawBundles();
      this.drawn = now;
      this.signature = signature;
      this.axes.right.copy(axes.right);
      this.axes.up.copy(axes.up);
      this.dirty = false;
      this.last = now;
    }
    // the ways round what is in their way of the links still waiting for theirs, a few each frame
    // (of the links routed last, which the indices are of)
    if (this.pending.length > 0 && !this.style.orthogonal) {
      const waiting = this.pending.filter((index) => index < this.routed.length);
      const detours: Detours = { ways: [], deadline: performance.now() + DETOUR_MS_PER_FRAME, pending: [], only: true };
      routeBends(waiting.map((index) => this.routed[index]), this.obstacles, axes, this.unit, this.style, undefined, detours);
      const found = detours.ways.map((points, at) => [waiting[at], points] as const).filter(([, points]) => points && points.length >= 2);
      if (found.length > 0) {
        const ways = [...this.detours];
        for (const [index, points] of found) ways[index] = wayOf(points!, `detour\u0000${index}`);
        this.detours = ways;
        this.drawBundles();
      }
      this.pending = detours.pending.map((at) => waiting[at]);
    }
    // the trees settle a little each frame (a step, or part of one over many trees), their junctions moving and
    // meeting, until they are cold; drawn again now and then meanwhile, and once settled
    if (this.bundles && !this.bundles.cold) {
      relaxBundles(this.bundles, SETTLE_MS_PER_FRAME);
      if (this.bundles.cold || now - this.drawn >= DRAW_EVERY_MS) {
        this.drawBundles();
        this.drawn = now;
      }
    }
    const still = 1e-3 * this.unit;
    const ease = (now: number, target: number): number => (Math.abs(target - now) < still ? target : now + (target - now) * EASE);
    for (const route of links.map((link) => link.route)) {
      route.bend = ease(route.bend, route.target);
      route.twist = ease(route.twist ?? 0, route.twistTarget ?? 0);
    }
  }

  /** Whether the trees of links are still settling. */
  get settling(): boolean {
    return this.bundles !== null && !this.bundles.cold;
  }

  /** Gives each link its way in its tree as the trees stand now, or none. */
  private drawBundles(): void {
    const ways = this.bundles ? bundleWays(this.bundles) : [];
    // a link from a layer to another goes by its doors, whatever tree it may be in
    this.routed.forEach((link, index) => {
      link.route.gathered = this.exits[index] ?? ways[index] ?? this.detours[index] ?? undefined;
    });
  }
}



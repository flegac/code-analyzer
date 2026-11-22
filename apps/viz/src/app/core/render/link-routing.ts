import * as THREE from 'three';

import type { GraphNode } from '../graph/graph-node';
import { crossesBox } from '../cluster/segment-box';
import { MAX_ORTHO_POINTS, ORTHO_STUB, type OrthoShape, linkPolyline, linkPorts, linkPortsOn, linkShapes, orthoPoints, type Port, validJoint } from './link-orthogonal';
import { type CurveStyle, DEFAULT_CURVE, type ScreenAxes, type SpanSide, linkCurve } from './link-span';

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
}

export interface RoutedEnds {
  source: GraphNode;
  target: GraphNode;
  /** What relation the link is: only links of the same kind, going the same way, may share a path. */
  relation?: string;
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
  /** A frame holds the cards of its cluster: a link with an end inside it is not crossing it. */
  const shelters = (box: Box, node: GraphNode): boolean => {
    if (box.node.meshes?.isFrame !== true) return false;
    if (!Number.isFinite(node.x + node.y + node.z)) return false;
    point.set(node.x, node.y, node.z);
    return Math.abs(point.dot(axes.right) - box.x) < box.halfWidth && Math.abs(point.dot(axes.up) - box.y) < box.halfHeight;
  };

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
        if (box.node === link.source || box.node === link.target || crossed.has(box) || shelters(box, link.source) || shelters(box, link.target)) continue;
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
/** What a run sharing a corridor with a link of its kind costs, as a share of another: they keep lanes apart all the same. */
const RIDE_SHARE = 0.3;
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
  const joinedShare = (port: Port, shape: OrthoShape, peer: string): number => {
    if (shape.kind !== 'joint' || !Number.isFinite(shape.joint)) return 0;
    const early = stub * JOINT_EARLY_REACH;
    let best = 0;
    for (const used of joints.get(jointKey(port)) ?? []) {
      if (used.peer !== peer) continue;
      const distance = Math.abs(used.line - shape.joint);
      if (distance < early) best = Math.max(best, 1 - distance / early);
    }
    return best;
  };
  const jointCost = (port: Port, shape: OrthoShape, peer: string, origin: string, joining: boolean): number => {
    if (shape.kind !== 'joint' || !Number.isFinite(shape.joint)) return 0;
    const early = stub * JOINT_EARLY_REACH;
    const takenWays = joints.get(jointKey(port)) ?? [];
    const shared = joinedShare(port, shape, peer);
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
    const middle = (exit + jointFar) / 2;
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

  links.forEach((link, index) => {
    linkPorts(link.source, link.target, axes, unit, a, b);
    if (link.source === link.target || !a.sided || !b.sided) return;
    jointFar = Math.abs(a.sx) > 0.5 ? b.x : b.y;
    const naturalFrom: SpanSide = { x: Math.sign(a.sx), y: Math.sign(a.sy) };
    const naturalTo: SpanSide = { x: Math.sign(b.sx), y: Math.sign(b.sy) };
    const shapes = linkShapes(a, b, unit, stub);
    // a middle line just past a card in the way goes round it with the same two bends: offer it to the router
    shapes.push(...edgeJoints(link));
    // the way already taken by the links going to the same card: ride it as soon as this link can reach it
    for (const used of joints.get(jointKey(a)) ?? []) {
      if ((used.peer === peerOf(link) || used.origin === originOf(link)) && validJoint(a, b, used.line, stub)) shapes.push({ kind: 'joint', slideA: 0, slideB: 0, joint: used.line, stub });
    }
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
      const joined = Math.max(joinedShare(a, shape, peerOf(link)), sharedArrival(shape));
      const score = CARD_COST * cards
        + LINK_COST * crossings
        + LENGTH_COST * lengthOf(count)
        + TURN_COST * (count - 2)
        + crowd(link.source, a, shape.slideA, gap, peerOf(link), originOf(link), true)
        + crowd(link.target, b, shape.slideB, gap, peerOf(link), originOf(link), false)
        + jointCost(a, shape, peerOf(link), originOf(link), true)
        + (KEY_SLIDE_COST * Math.abs(shape.slideA)) / gap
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
          for (const used of joints.get(jointKey(a)) ?? []) {
            if ((used.peer === peerOf(link) || used.origin === originOf(link)) && validJoint(a, b, used.line, stub)) options.push({ kind: 'joint', slideA: 0, slideB: 0, joint: used.line, stub });
          }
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

  // Two links of one card can still cross when the one routed first took the row the other needed. Now that every
  // way is known, swap their rows on that card when it untangles the drawing without running over a card.
  const portsOf = (index: number, shape: OrthoShape): [Port, Port] => {
    const fresh = (): Port => ({ at: new THREE.Vector3(), x: 0, y: 0, sx: 0, sy: 0, sided: false, low: 0, high: 0 });
    const [from, to] = [fresh(), fresh()];
    const link = links[index];
    if (shape.fromSide && shape.toSide) linkPortsOn(link.source, link.target, axes, unit, shape.fromSide, shape.toSide, from, to);
    else linkPorts(link.source, link.target, axes, unit, from, to);
    return [from, to];
  };
  const wireOf = (index: number, shape: OrthoShape): number[] => {
    const [from, to] = portsOf(index, shape);
    const count = orthoPoints(xs, ys, from, to, unit, shape);
    const wire: number[] = [];
    for (let at = 0; at + 1 < count; at++) wire.push(xs[at], ys[at], xs[at + 1], ys[at + 1]);
    return wire;
  };
  const crossingsOf = (wire: number[], other: number[]): number => {
    let crossings = 0;
    for (let at = 0; at + 3 < wire.length; at += 4) {
      for (let piece = 0; piece + 3 < other.length; piece += 4) {
        if (piecesCross(wire[at], wire[at + 1], wire[at + 2], wire[at + 3], other[piece], other[piece + 1], other[piece + 2], other[piece + 3])) crossings++;
      }
    }
    return crossings;
  };
  const cardsOf = (index: number, shape: OrthoShape): number => {
    const [from, to] = portsOf(index, shape);
    const count = orthoPoints(xs, ys, from, to, unit, shape);
    return cardCrossings(links[index].source, links[index].target, count);
  };
  const clampSlide = (index: number, shape: OrthoShape, at: Port, slide: number): number => Math.max(at.low - alongOf(at), Math.min(at.high - alongOf(at), slide));
  const wires = links.map((_link, index) => pieces.get(index)?.wire ?? []);
  for (let i = 0; i < links.length; i++) {
    let si = chosen[i];
    if (!si) continue;
    for (let j = i + 1; j < links.length; j++) {
      let sj = chosen[j];
      if (!sj) continue;
      const sameSource = links[i].source === links[j].source;
      const sameTarget = links[i].target === links[j].target;
      if (!sameSource && !sameTarget) continue;
      if (crossingsOf(wires[i], wires[j]) === 0) continue;
      const [ai] = portsOf(i, si);
      const [aj] = portsOf(j, sj);
      const choices: [OrthoShape, OrthoShape][] = [];
      if (sameSource && si.fromSide && si.toSide && sj.fromSide && sj.toSide
        && (si.fromSide.x !== sj.fromSide.x || si.fromSide.y !== sj.fromSide.y)) {
        choices.push([{ ...si, fromSide: sj.fromSide }, { ...sj, fromSide: si.fromSide }]);
      }
      if (sameTarget && si.fromSide && si.toSide && sj.fromSide && sj.toSide
        && (si.toSide.x !== sj.toSide.x || si.toSide.y !== sj.toSide.y)) {
        choices.push([{ ...si, toSide: sj.toSide }, { ...sj, toSide: si.toSide }]);
      }
      if (sameSource && si.kind === sj.kind && ai.sided && aj.sided && Math.abs(ai.sx - aj.sx) < 1e-9 && Math.abs(ai.sy - aj.sy) < 1e-9) {
        const slideI = clampSlide(i, si, ai, sj.slideA);
        const slideJ = clampSlide(j, sj, aj, si.slideA);
        if (Math.abs(slideI - si.slideA) > 1e-6 && Math.abs(slideJ - sj.slideA) > 1e-6) {
          choices.push([{ ...si, slideA: slideI }, { ...sj, slideA: slideJ }]);
        }
      }
      if (sameTarget && si.kind === sj.kind) {
        const [bi] = [portsOf(i, si)[1]];
        const [bj] = [portsOf(j, sj)[1]];
        if (bi.sided && bj.sided && Math.abs(bi.sx - bj.sx) < 1e-9 && Math.abs(bi.sy - bj.sy) < 1e-9) {
          const slideI = clampSlide(i, si, bi, sj.slideB);
          const slideJ = clampSlide(j, sj, bj, si.slideB);
          if (Math.abs(slideI - si.slideB) > 1e-6 && Math.abs(slideJ - sj.slideB) > 1e-6) {
            choices.push([{ ...si, slideB: slideI }, { ...sj, slideB: slideJ }]);
          }
        }
      }
      for (const [candidateI, candidateJ] of choices) {
        // a different border has a different stretch to slide along: keep the row inside the side it now leaves
        const [fromI, toI] = portsOf(i, candidateI);
        const [fromJ, toJ] = portsOf(j, candidateJ);
        const nextI: OrthoShape = { ...candidateI, slideA: clampSlide(i, candidateI, fromI, candidateI.slideA), slideB: clampSlide(i, candidateI, toI, candidateI.slideB) };
        const nextJ: OrthoShape = { ...candidateJ, slideA: clampSlide(j, candidateJ, fromJ, candidateJ.slideA), slideB: clampSlide(j, candidateJ, toJ, candidateJ.slideB) };
        if (cardsOf(i, nextI) > cardsOf(i, si) || cardsOf(j, nextJ) > cardsOf(j, sj)) continue;
        const wireI = wireOf(i, nextI);
        const wireJ = wireOf(j, nextJ);
        let before = crossingsOf(wires[i], wires[j]);
        let after = crossingsOf(wireI, wireJ);
        for (let k = 0; k < links.length; k++) {
          if (k === i || k === j) continue;
          before += crossingsOf(wires[i], wires[k]) + crossingsOf(wires[j], wires[k]);
          after += crossingsOf(wireI, wires[k]) + crossingsOf(wireJ, wires[k]);
        }
        if (after < before) {
          chosen[i] = si = nextI;
          chosen[j] = sj = nextJ;
          wires[i] = wireI;
          wires[j] = wireJ;
        }
      }
    }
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
    // right-angled links keep the way they were routed while the view turns: recomputing them on every rotation makes
    // the whole drawing jump, and is the main cost of orbiting a data model laid out in space
    const turned = !this.style.orthogonal && axesMoved(axes, this.axes);
    const changed = this.dirty || Math.abs(signature - this.signature) > 1e-6 * Math.max(1, Math.abs(signature)) || turned;
    if (changed && now - this.last >= ROUTE_EVERY_MS) {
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
        const twists = new Float64Array(links.length);
        const bends = routeBends(links, this.obstacles, axes, this.unit, this.style, twists);
        links.forEach(({ route }, index) => {
          route.target = bends[index];
          route.twistTarget = twists[index];
          route.shape = null;
        });
      }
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






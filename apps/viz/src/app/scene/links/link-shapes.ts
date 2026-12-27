import * as THREE from 'three';
import type { GraphNode } from '../../graph/model/graph-node';
import { crossesBox } from '../../layout/clusters/operations/segment-box';
import { ORTHO_STUB, type OrthoShape, linkPorts, linkPortsOn, linkShapes, orthoPoints, type Port, validJoint } from './link-orthogonal';
import { type Rect, findPath } from './link-pathfind';
import { type Run, laneRibbon, ribbons } from './link-nudge';
import { type CurveStyle, DEFAULT_CURVE, type ScreenAxes, type SpanSide, startsOnRow } from './link-span';
import { type Area, areaOnScreen, leavesArea, wallsAround } from './link-areas';
import { piecesCross, sharedRun, piecesNear, PieceGrid } from './link-pieces';
import { type Box, DETOUR_ROOM, MAX_ROUTED, OUTSIDE_COST, type RoutedEnds, point } from './link-routing-model';
import { Grid } from './link-bends';

/** Works out the shapes of the links of a data model: their sides, slots and curves. */

/** Links that go round by a path of their own, at most, so that routing stays quick however many cross something. */
const MAX_DETOURS = 300;

/** What each turn of a detour costs, in node radii of length, and how many it may have: more would not be drawn whole. */
const DETOUR_TURN = 6;

const MAX_DETOUR_TURNS = 5;

const RIBBON_GAP = 3;

const RIBBON_REACH = 2.5;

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

import type { GraphNode } from '../../graph/model/graph-node';
import { type OrthoShape, orthoPoints, type Port, validJoint } from './link-orthogonal';
import { piecesCross, sharedRun, piecesNear, PieceGrid } from './link-pieces';
import { type RoutedEnds } from './link-routing-model';
import { ShapeScene } from './link-shape-scene';

/** The ways already taken, which the next link shares or keeps clear of. */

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

const STUB_REACH = 3;

/** A middle line far from the middle of the way bends the link away from its straight course: that costs. */
const JOINT_ALIGN_COST = 4;

/** How far from the card the early way out is still preferred, in stubs. */
const JOINT_EARLY_REACH = 8;

/** Links leaving the same card stay together: their ways part late, not at the border. */
const JOINT_LATE_COST = 1;

/** A turn may ride another one only when they lead to the same place; less than a crossed link, so it never adds one. */
const MERGE_BONUS = 0.2;

const SEPARATE_COST = 5;

/** How many lanes either side of the way of a companion a link tries, to bundle with it. */
const BUNDLE_LANES = 5;

/** The line a run along a side of a card stands on, after its port slid. */
export const alongOf = (port: Port): number => (Math.abs(port.sx) > 0.5 ? port.y : port.x);
/** Which side of which card a run leaves or reaches: links on the same one are kept apart. */
export const sideKey = (node: GraphNode, port: Port): string | null => (port.sided ? `${node.id}\u0000${Math.abs(port.sx) > 0.5 ? `h${Math.sign(port.sx)}` : `v${Math.sign(port.sy)}`}` : null);
/** Links ride together only when they are the same relation and go the same way. */
export const peerOf = (link: RoutedEnds): string => `${link.relation ?? ''}\u0000${link.target.id}`;
export const originOf = (link: RoutedEnds): string => `${link.relation ?? ''}\u0000${link.source.id}`;
/** The axis a middle line runs across, shared by all the links leaving a side of their cards the same way. */
export const jointKey = (port: Port): string => (Math.abs(port.sx) > 0.5 ? `x${Math.sign(port.sx)}` : `y${Math.sign(port.sy)}`);

interface Taking {
  line: number;
  peer: string;
  origin: string;
}

/** What the links routed so far took, and what that costs the next one: sides of cards, middle lines, pieces. */
export class TakenWays {
  /** The coordinate of the other card on the axis the middle lines run across, for the link being routed. */
  jointFar = 0;
  /** Whether the link being routed has companions near it: reaching the same card from near ('in'), or leaving the same card for near ones ('out'). */
  bundle: 'in' | 'out' | null = null;
  private readonly wired: PieceGrid;
  private readonly pieces = new Map<number, { wire: number[]; peer: string; origin: string }>();
  private readonly neighbours = new Set<number>();
  /** Lines already taken on each side of a card, with both ends of the link that took them. */
  private readonly taken = new Map<string, Taking[]>();
  /** Middle lines already taken, with both ends of the link that took them. */
  private readonly joints = new Map<string, Taking[]>();

  constructor(private readonly scene: ShapeScene) {
    this.wired = new PieceGrid(Math.max(scene.middle * 1.5, 6 * scene.unit));
  }

  /** The lines taken on a side of a card. */
  on(key: string | null): readonly Taking[] {
    return key === null ? [] : (this.taken.get(key) ?? []);
  }

  /** The pieces of the links routed before this one that the path crosses, or lies against when they go the same way. */
  readonly linkCrossings = (count: number, peer: string, origin: string): number => {
    const { xs, ys, unit } = this.scene;
    const { wired, pieces, neighbours } = this;
    const lineAt = (ax: number, ay: number, bx: number, by: number): number => (Math.abs(ay - by) < 1e-9 ? ay : ax);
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

  readonly crowd = (node: GraphNode, port: Port, slide: number, gap: number, peer: string, origin: string, leaving: boolean): number => {
    const { taken } = this;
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

  private record(node: GraphNode, port: Port, slide: number, peer: string, origin: string): void {
    const key = sideKey(node, port);
    if (key === null) return;
    this.taken.set(key, [...(this.taken.get(key) ?? []), { line: alongOf(port) + slide, peer, origin }]);
  }

  /** How much of a way already taken to the same card this shape rides, 0 to 1. */
  readonly joinedShare = (port: Port, shape: OrthoShape, peer: string, origin = ''): number => {
    const { joints } = this;
    const { stub } = this.scene;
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

  /**
   * A middle line close to the card crowds its border; links to the same card join it early, while links leaving the
   * same card keep their common way until late. `joining` is false while the kind of the link is settled.
   */
  readonly jointCost = (port: Port, shape: OrthoShape, peer: string, origin: string, joining: boolean): number => {
    const { joints, joinedShare, bundle, jointFar } = this;
    const { stub, unit } = this.scene;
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
   * The middle lines of the links of its kind already routed, and the lanes beside them: a link rides their way, as
   * close as the room between runs allows, rather than turning anywhere else. A bundle needs the lanes: lying on the
   * very line of another costs more than a turn elsewhere, so only the lanes beside it can gather the links.
   */
  readonly companionJoints = (link: RoutedEnds): OrthoShape[] => {
    const { joints } = this;
    const { a, b, gap, stub } = this.scene;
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

  /** How much of a way already taken on the card it reaches this shape rides, 0 to 1. */
  readonly sharedArrival = (link: RoutedEnds, shape: OrthoShape): number => {
    const { b, gap } = this.scene;
    const line = alongOf(b) + shape.slideB;
    let best = 0;
    for (const used of this.on(sideKey(link.target, b))) {
        if (used.peer !== peerOf(link)) continue;
        const distance = Math.abs(used.line - line);
        if (distance < gap * STUB_REACH) best = Math.max(best, 1 - distance / (gap * STUB_REACH));
    }
    return best;
  };

  /** Takes the way the link at `index` runs, the ports being those of `shape`. */
  keep(index: number, link: RoutedEnds, shape: OrthoShape): void {
    const { a, b, xs, ys, unit } = this.scene;
    const { joints, pieces, wired } = this;
    this.record(link.source, a, shape.slideA, peerOf(link), originOf(link));
    this.record(link.target, b, shape.slideB, peerOf(link), originOf(link));
    if (shape.kind === 'joint' && Number.isFinite(shape.joint)) {
      const key = jointKey(a);
      joints.set(key, [...(joints.get(key) ?? []), { line: shape.joint, peer: peerOf(link), origin: originOf(link) }]);
    }
    const count = orthoPoints(xs, ys, a, b, unit, shape);
    const wire: number[] = [];
    for (let at = 0; at + 1 < count; at++) {
      wire.push(xs[at], ys[at], xs[at + 1], ys[at + 1]);
      wired.add(index, xs[at], ys[at], xs[at + 1], ys[at + 1]);
    }
    pieces.set(index, { wire, peer: peerOf(link), origin: originOf(link) });
  }
}

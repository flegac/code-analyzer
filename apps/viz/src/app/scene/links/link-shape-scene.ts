import * as THREE from 'three';
import type { GraphNode } from '../../graph/model/graph-node';
import { crossesBox } from '../../layout/clusters/operations/segment-box';
import { ORTHO_STUB, type OrthoShape, linkPorts, linkPortsOn, orthoPoints, type Port } from './link-orthogonal';
import { type CurveStyle, type ScreenAxes } from './link-span';
import { type Area, areaOnScreen, leavesArea } from './link-areas';
import { type Box, OUTSIDE_COST, type RoutedEnds } from './link-routing-model';
import { Grid } from './link-bends';

/** The geometry a right-angled link is routed through. */

/** Room kept between the runs of links that leave or reach the same side of a card, in node radii. */
const PARALLEL_GAP = 3;

const portA: Port = { at: new THREE.Vector3(), x: 0, y: 0, sx: 0, sy: 0, sided: false, low: 0, high: 0 };

const portB: Port = { at: new THREE.Vector3(), x: 0, y: 0, sx: 0, sy: 0, sided: false, low: 0, high: 0 };

/** The cards as the screen shows them, and the ports and points of the link being routed over them. */
export class ShapeScene {
  readonly gap: number;
  readonly stub: number;
  readonly margin: number;
  /** The size of the card in the middle of them all. */
  readonly middle: number;
  readonly own: ReadonlyMap<GraphNode, Box>;
  readonly a: Port = portA;
  readonly b: Port = portB;
  readonly xs: number[] = [];
  readonly ys: number[] = [];
  /** The box the link being routed keeps in, if any: leaving it costs as much as crossing cards. */
  area: Area | null = null;
  private readonly areas: readonly (Area | null)[];
  private readonly grid: Grid;
  private readonly inset: number;
  private readonly near = new Set<Box>();

  constructor(
    links: readonly RoutedEnds[],
    readonly boxes: readonly Box[],
    readonly axes: ScreenAxes,
    readonly unit: number,
    style: CurveStyle,
  ) {
    this.gap = PARALLEL_GAP * unit;
    this.stub = ORTHO_STUB * unit;
    this.areas = links.map((link) => (link.box ? areaOnScreen(link.box, link.source.z, axes) : null));
    const sides = boxes.map((box) => 2 * Math.max(box.halfWidth, box.halfHeight)).sort((a, b) => a - b);
    this.middle = sides[Math.floor(sides.length / 2)];
    this.grid = new Grid(boxes, Math.max(this.middle * 2, 4 * unit));
    this.margin = style.clearance * unit;
    this.own = new Map(boxes.map((box) => [box.node, box] as const));
    this.inset = -0.05 * unit;
  }

  /** From now on, the link at `index` is the one routed. */
  enter(index: number): void {
    this.area = this.areas[index];
  }

  /** Only the cards near a corridor can need a line that clears them: no scan of every card per link. */
  readonly boxesNear = (ax: number, ay: number, bx: number, by: number, pad: number): Box[] => {
    this.near.clear();
    this.grid.near(Math.min(ax, bx) - pad, Math.min(ay, by) - pad, Math.max(ax, bx) + pad, Math.max(ay, by) + pad, this.near);
    return [...this.near];
  };

  /** A frame holds the cards of its cluster: a link with an end inside it is not crossing it. */
  readonly shelters = (box: Box): boolean => {
    const { a, b } = this;
      if (box.node.meshes?.isFrame !== true) return false;
      const inside = (x: number, y: number): boolean => Math.abs(x - box.x) < box.halfWidth && Math.abs(y - box.y) < box.halfHeight;
      return inside(a.x, a.y) || inside(b.x, b.y);
  };

  /** The cards the path crosses: any but the two it joins, and those it runs back over. */
  readonly cardCrossings = (source: GraphNode, target: GraphNode, count: number): number => {
    const { xs, ys, near, grid, margin, inset, own, area, shelters } = this;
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

  readonly lengthOf = (count: number): number => {
    const { xs, ys } = this;
      let length = 0;
      for (let at = 0; at + 1 < count; at++) length += Math.hypot(xs[at + 1] - xs[at], ys[at + 1] - ys[at]);
      return length;
  };

  /** The points of the link run as `shape`, left in `xs` and `ys`; how many there are. */
  readonly trace = (shape: OrthoShape): number => orthoPoints(this.xs, this.ys, this.a, this.b, this.unit, shape);

  /** Puts the ports where the link leaves and reaches its cards: on the sides `shape` says, else the facing ones. */
  readonly portsOf = (link: RoutedEnds, shape?: OrthoShape): void => {
    const { axes, unit, a, b } = this;
    if (shape?.fromSide && shape.toSide) linkPortsOn(link.source, link.target, axes, unit, shape.fromSide, shape.toSide, a, b);
    else linkPorts(link.source, link.target, axes, unit, a, b);
  };
}

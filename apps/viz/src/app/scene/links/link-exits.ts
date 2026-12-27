import * as THREE from 'three';

import type { ProjectBlock } from '../../layout/clusters/operations/project-block';
import { crossesBox } from '../../layout/clusters/operations/segment-box';
import type { GraphNode } from '../../graph/model/graph-node';
import { isAnnexBlock } from '../../graph/model/vault';
import { BEND } from './link-gather-model';
import { type End, curve, elbows, straighten } from './link-turns';
import { type GatheredWay } from './link-gathered-way';
import { ORTHO_STUB, type Port, linkPortsOn } from './link-orthogonal';
import { type Rect, findPath } from './link-pathfind';
import { type ScreenAxes, type SpanSide, startsOnRow } from './link-span';
import { type Area, type LayerBox } from './link-areas';

export { type Area, type LayerBox, areaOnScreen, leavesArea, wallsAround } from './link-areas';

/**
 * A link from a layer of a Data Vault to another: it leaves its layer across the border (a side or its bottom, never its
 * top, where the title of the layer stands) that leads both towards the other layer and out of its own soonest, rather
 * than threading between the cards of its layer, and comes into the other layer the same way.
 */
export interface Crossing {
  from: LayerBox;
  to: LayerBox;
  /** Every layer: the way between the two keeps out of them. */
  layers: readonly LayerBox[];
  /**
   * Whether a link may leave or enter a box across its top. Not in a Data Vault, whose layers stand in one row under
   * their titles; in a data model, whose boxes stand one over the other too, it may.
   */
  topOpen?: boolean;
}

/** The boxes of a view laid out in boxes (the layers of a Data Vault, not those of its annex; the schemas of a data model), by box. */
export function layerBoxes(blocks: readonly ProjectBlock[]): Map<string, LayerBox> {
  return new Map(
    blocks
      .filter((block) => !isAnnexBlock(block.id))
      .map((block) => [block.id, { left: block.center.x - block.width / 2, right: block.center.x + block.width / 2, top: block.center.y + block.height / 2, bottom: block.center.y - block.height / 2 }] as const),
  );
}

/** What a card crossed costs, in node radii of length; and a layer crossed between the two. */
const CARD_COST = 40;
const LAYER_COST = 200;
/**
 * What going away from the destination costs, per length gone that way, on top of the length itself: a way may turn
 * back (to leave its box on the side that is clear), but only when nothing better is left.
 */
const BACKWARD = 3;
/** How far out of its layer a link turns towards the other, in stubs, at most: half the room between the layers. */
const OUT = 2;
/** Beyond this many links, the right-angled ones go by their simplest way between their turns. */
const MAX_SEARCHED = 400;
const TURN = 6;
const MAX_TURNS = 4;

interface Box {
  node: GraphNode;
  x: number;
  y: number;
  halfWidth: number;
  halfHeight: number;
}

const portA: Port = { at: new THREE.Vector3(), x: 0, y: 0, sx: 0, sy: 0, sided: false, low: 0, high: 0 };
const portB: Port = { at: new THREE.Vector3(), x: 0, y: 0, sx: 0, sy: 0, sided: false, low: 0, high: 0 };
const point = new THREE.Vector3();
const clamp = (value: number, low: number, high: number): number => (low > high ? (low + high) / 2 : Math.min(high, Math.max(low, value)));

/**
 * The ways of the links from a layer of a Data Vault to another (`crossing` set), in the scene, from the border of their
 * source to that of their target; null for the others. Each leaves its layer at the point of its border that makes the
 * shortest way to the other layer for the fewest cards crossed (in its own layer, between the layers, in the other one),
 * a little out of the box; comes into the other layer the same way; and runs straight between, turning tight at those
 * points. `orthogonal`, the pieces turn at right angles round the cards (`obstacles`).
 */
export function exitPaths(
  links: readonly { source: GraphNode; target: GraphNode; crossing?: Crossing }[],
  obstacles: readonly GraphNode[],
  axes: ScreenAxes,
  unit: number,
  orthogonal: boolean,
  clearance = 0.6,
): (GatheredWay | null)[] {
  const ways: (GatheredWay | null)[] = links.map(() => null);
  if (!links.some((link) => link.crossing)) return ways;
  const stub = ORTHO_STUB * unit;
  const margin = clearance * unit;
  const screen = (x: number, y: number, z: number): { x: number; y: number } => {
    point.set(x, y, z);
    return { x: point.dot(axes.right), y: point.dot(axes.up) };
  };
  const boxes: Box[] = obstacles
    .filter((node) => node.meshes?.cardExtent?.() && Number.isFinite(node.x + node.y + node.z))
    .map((node) => {
      const extent = node.meshes!.cardExtent!()!;
      return { node, ...screen(node.x, node.y, node.z), halfWidth: extent.width / 2, halfHeight: extent.height / 2 };
    });
  const areaOf = (box: LayerBox, z: number): Area => {
    const [a, b] = [screen(box.left, box.bottom, z), screen(box.right, box.top, z)];
    return { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), y0: Math.min(a.y, b.y), y1: Math.max(a.y, b.y) };
  };
  /** The cards a straight piece crosses, but the two the link joins. */
  const cardsCrossed = (a: { x: number; y: number }, b: { x: number; y: number }, own: ReadonlySet<GraphNode>): number => {
    let crossed = 0;
    const [x0, x1, y0, y1] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
    for (const box of boxes) {
      if (own.has(box.node) || box.x + box.halfWidth < x0 || box.x - box.halfWidth > x1 || box.y + box.halfHeight < y0 || box.y - box.halfHeight > y1) continue;
      if (crossesBox(a.x, a.y, b.x, b.y, box, margin)) crossed++;
    }
    return crossed;
  };
  /** The layers a straight piece cuts through. */
  const layersCut = (a: { x: number; y: number }, b: { x: number; y: number }, areas: readonly Area[]): number =>
    areas.filter((area) => crossesBox(a.x, a.y, b.x, b.y, { x: (area.x0 + area.x1) / 2, y: (area.y0 + area.y1) / 2, halfWidth: (area.x1 - area.x0) / 2 - 1e-6, halfHeight: (area.y1 - area.y0) / 2 - 1e-6 }, 0)).length;
  let searched = 0;

  links.forEach((link, index) => {
    const { crossing, source, target } = link;
    if (!crossing || source === target) return;
    const z = source.z;
    const [from, to] = [areaOf(crossing.from, z), areaOf(crossing.to, z)];
    const areas = crossing.layers.map((box) => areaOf(box, z));
    const [start, end] = [screen(source.x, source.y, source.z), screen(target.x, target.y, target.z)];
    // a little out of the layers, but never past the middle of the room between them
    const between = Math.max(to.x0 - from.x1, from.x0 - to.x1, to.y0 - from.y1, from.y0 - to.y1);
    const out = between > 0 ? Math.min(OUT * stub, between / 2) : OUT * stub;
    const own = new Set([source, target]);

    // the doors of a layer: on its sides and at its bottom, as near the card as they allow, a little out of the box.
    // Never across its top, where its title stands: the links keep under the titles of the layers
    const doors = (area: Area, near: { x: number; y: number }): End[] => [
      { x: area.x1 + out, y: clamp(near.y, area.y0, area.y1), sx: 1, sy: 0 },
      { x: area.x0 - out, y: clamp(near.y, area.y0, area.y1), sx: -1, sy: 0 },
      { x: clamp(near.x, area.x0, area.x1), y: area.y0 - out, sx: 0, sy: -1 },
      ...(crossing.topOpen ? [{ x: clamp(near.x, area.x0, area.x1), y: area.y1 + out, sx: 0, sy: 1 }] : []),
    ];
    let best: { exit: End; entry: End; cost: number } | null = null;
    for (const exit of doors(from, start)) {
      for (const entry of doors(to, end)) {
        const length = Math.hypot(exit.x - start.x, exit.y - start.y) + Math.hypot(entry.x - exit.x, entry.y - exit.y) + Math.hypot(end.x - entry.x, end.y - entry.y);
        const cards = cardsCrossed(start, exit, own) + cardsCrossed(exit, entry, own) + cardsCrossed(entry, end, own);
        // the length gone away from the destination, on each leg of the way
        const [wx, wy] = [end.x - start.x, end.y - start.y];
        const way = Math.hypot(wx, wy) || 1;
        const backward = [[start, exit], [exit, entry], [entry, end]].reduce((sum, [a, b]) => sum + Math.max(0, -((b.x - a.x) * wx + (b.y - a.y) * wy) / way), 0);
        const cost = (length + BACKWARD * backward) / unit + CARD_COST * cards + LAYER_COST * layersCut(exit, entry, areas);
        if (!best || cost < best.cost) best = { exit, entry, cost };
      }
    }
    if (!best) return;
    const { exit, entry } = best;

    // the cards are left and reached across the sides facing those doors; a key's row keeps its side
    const sideTowards = (from: { x: number; y: number }, to: { x: number; y: number }): SpanSide => {
      const [dx, dy] = [to.x - from.x, to.y - from.y];
      return Math.abs(dx) >= Math.abs(dy) ? { x: Math.sign(dx) || 1, y: 0 } : { x: 0, y: Math.sign(dy) || 1 };
    };
    const keyed = startsOnRow(source, target);
    const fromSide = keyed ? { x: Math.sign(exit.x - start.x) || 1, y: 0 } : sideTowards(start, exit);
    linkPortsOn(source, target, axes, unit, fromSide, sideTowards(end, entry), portA, portB);
    const leave: End = { x: portA.x, y: portA.y, sx: portA.sx, sy: portA.sy };
    const reach: End = { x: portB.x, y: portB.y, sx: portB.sx, sy: portB.sy };

    let corners: { x: number; y: number }[];
    if (!orthogonal) {
      // straight between the doors, turning tight at each: the way at a door halves the turn it makes there
      const turnAt = (before: { x: number; y: number }, at: { x: number; y: number }, after: { x: number; y: number }): { x: number; y: number } => {
        const unitOf = (dx: number, dy: number) => {
          const length = Math.hypot(dx, dy) || 1;
          return { x: dx / length, y: dy / length };
        };
        const [u, v] = [unitOf(at.x - before.x, at.y - before.y), unitOf(after.x - at.x, after.y - at.y)];
        return unitOf(u.x + v.x, u.y + v.y);
      };
      const [t1, t2] = [turnAt(leave, exit, entry), turnAt(exit, entry, reach)];
      const handle = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.min(BEND * stub, 0.5 * Math.hypot(b.x - a.x, b.y - a.y));
      corners = [
        ...curve(leave, { x: exit.x, y: exit.y, sx: -t1.x, sy: -t1.y }, handle(leave, exit)),
        ...curve({ x: exit.x, y: exit.y, sx: t1.x, sy: t1.y }, { x: entry.x, y: entry.y, sx: -t2.x, sy: -t2.y }, handle(exit, entry)).slice(1),
        ...curve({ x: entry.x, y: entry.y, sx: t2.x, sy: t2.y }, reach, handle(entry, reach)).slice(1),
      ];
    } else {
      // out of the layer across the door's side, and into the other across its own
      const search = searched++ < MAX_SEARCHED;
      const rects: Rect[] = boxes.map((box) => {
        const room = own.has(box.node) ? 0 : margin;
        return { x0: box.x - box.halfWidth - room, y0: box.y - box.halfHeight - room, x1: box.x + box.halfWidth + room, y1: box.y + box.halfHeight + room };
      });
      // nor over the layers of a Data Vault: the room above their tops is closed
      if (!crossing.topOpen) {
        const far = 1e9;
        rects.push({ x0: -far, y0: Math.max(...areas.map((area) => area.y1)), x1: far, y1: far });
      }
      const leg = (a: End, b: End): { x: number; y: number }[] => {
        const found = search ? findPath(a, b, rects, stub, TURN * unit, MAX_TURNS) : null;
        return found ? found.xs.map((x, at) => ({ x, y: found.ys[at] })) : elbows(a, b, stub);
      };
      // a door is passed going out of the first layer, then going into the other
      const across = (a: End, b: End): End => {
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        return Math.abs(dx) >= Math.abs(dy) ? { ...a, sx: Math.sign(dx) || 1, sy: 0 } : { ...a, sx: 0, sy: Math.sign(dy) || 1 };
      };
      const outward = across(exit, entry);
      const inward = across(entry, reach);
      corners = straighten([
        ...leg(leave, { ...exit, sx: -exit.sx, sy: -exit.sy }),
        ...leg(outward, { ...entry, sx: entry.sx, sy: entry.sy }).slice(1),
        ...leg(inward, reach).slice(1),
      ]);
    }
    // back into the scene, in the plane of the source
    const origin = screen(source.x, source.y, source.z);
    const anchor = new THREE.Vector3(source.x, source.y, source.z);
    const points = corners.map((at) => anchor.clone().addScaledVector(axes.right, at.x - origin.x).addScaledVector(axes.up, at.y - origin.y));
    let length = 0;
    for (let at = 0; at + 1 < points.length; at++) length += points[at].distanceTo(points[at + 1]);
    // drawn as a way of its own: one piece, its gradient along it from its source
    ways[index] = { points, group: `exit:${index}`, common: 'start', pieces: [{ id: `exit:${index}`, to: length }], span: Math.max(length, 1e-9) };
  });
  return ways;
}

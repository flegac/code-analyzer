import { type OrthoShape, validJoint } from './link-orthogonal';
import { type Rect, findPath } from './link-pathfind';
import { type Run, laneRibbon, ribbons } from './link-nudge';
import { wallsAround } from './link-areas';
import { type Box, DETOUR_ROOM, type RoutedEnds } from './link-routing-model';
import { ShapeScene } from './link-shape-scene';

/** What is done once every link has its shape: ways round, and ribbons. */

/** Links that go round by a path of their own, at most, so that routing stays quick however many cross something. */
const MAX_DETOURS = 300;

/** What each turn of a detour costs, in node radii of length, and how many it may have: more would not be drawn whole. */
const DETOUR_TURN = 6;

const MAX_DETOUR_TURNS = 5;

const RIBBON_GAP = 3;

const RIBBON_REACH = 2.5;

/**
 * A link that still crosses a card or a cluster after all the two-bend ways were tried goes round by a path of as many
 * turns as it needs, found on the grid the borders of everything in the way make: nothing is crossed when one exists.
 */
export function goRound(scene: ShapeScene, links: readonly RoutedEnds[], chosen: (OrthoShape | null)[]): void {
  const { a, b, unit, stub, margin, own, boxesNear, shelters, cardCrossings, trace, portsOf } = scene;
  let tried = 0;
  for (let index = 0; index < links.length && tried < MAX_DETOURS; index++) {
    const [link, shape] = [links[index], chosen[index]];
    scene.enter(index);
    if (!shape || link.source === link.target) continue;
    portsOf(link, shape);
    if (!a.sided || !b.sided || cardCrossings(link.source, link.target, trace(shape)) === 0) continue;
    tried++;
    const [low, high] = [Math.min(a.x, b.x) - DETOUR_ROOM * stub, Math.max(a.x, b.x) + DETOUR_ROOM * stub];
    const [bottom, top] = [Math.min(a.y, b.y) - DETOUR_ROOM * stub, Math.max(a.y, b.y) + DETOUR_ROOM * stub];
    // a link inside one box goes round inside it
    const rects: Rect[] = scene.area ? wallsAround(scene.area) : [];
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

/**
 * Ribbons: links whose middle lines follow one corridor run side by side, evenly spaced, in the order that crosses
 * the fewest links. A ribbon whose lanes would meet a card, or leave the room the stubs keep, stays as it was.
 */
export function alignRibbons(scene: ShapeScene, links: readonly RoutedEnds[], chosen: (OrthoShape | null)[]): void {
  const { a, b, unit, stub, cardCrossings, trace, portsOf } = scene;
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
      scene.enter(run.index);
      const shape = chosen[run.index]!;
      portsOf(link, shape);
      if (!validJoint(a, b, line, shape.stub ?? stub)) return false;
      const before = trace(shape);
      const crossed = cardCrossings(link.source, link.target, before);
      const after = trace({ ...shape, joint: line, reach: 0 });
      return cardCrossings(link.source, link.target, after) <= crossed;
    });
    if (lines) for (const [index, line] of lines) chosen[index] = { ...chosen[index]!, joint: line, reach: 0 };
  }
}

import { type OrthoShape } from './link-orthogonal';
import { type RoutedEnds } from './link-routing-model';
import { ShapeScene } from './link-shape-scene';
import { TakenWays, alongOf, peerOf, sideKey } from './link-shape-taken';
import { type Places } from './link-shape-plan';

/** The shapes offered to the router for one link. */

/** How many stubs a middle line may run past the card it reaches, to go round a card in the way. */
const JOINT_REACH = 6;

/** How far from its own line a run is tried, at most. */
const SLIDE_TRIES = 4;

/** How evenly the place a card leaves is used. */
const SPREAD_STEPS = 6;

/**
 * The middle lines that run just past the cards near the way: a card in the path is gone round with the same two
 * bends, on either of its sides, taking the room it needs past the ends when it stands off the straight run.
 */
export function edgeJoints(scene: ShapeScene, link: RoutedEnds): OrthoShape[] {
  const { a, b, stub, margin, middle, boxesNear, shelters } = scene;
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
}

/** A straight link can meet any height both sides allow: the lines clear of the runs already placed are added. */
export function addStraightLines(family: OrthoShape[], scene: ShapeScene, taken: TakenWays, places: Places, index: number, link: RoutedEnds, base: OrthoShape): void {
  const { a, b, gap, margin, boxesNear, shelters } = scene;
  const { arrivals, departures } = places;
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
    for (const used of taken.on(key)) {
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
}

/** The places a link that turns may reach, and the sides it may slide along: added to the shapes of its kind. */
export function addTurns(family: OrthoShape[], scene: ShapeScene, taken: TakenWays, places: Places, index: number, link: RoutedEnds, base: OrthoShape): void {
  const { a, b, gap, margin, boxesNear, shelters } = scene;
  const { arrivals, departures, lanes } = places;
  // it leaves across one side and reaches the card across the other: only then has its last run a lane of its own
  const turnsAcross = Math.abs(a.sx) > 0.5 !== Math.abs(b.sx) > 0.5;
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
  for (const used of taken.on(key)) {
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

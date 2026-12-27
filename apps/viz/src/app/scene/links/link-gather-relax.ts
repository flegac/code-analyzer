import { ORTHO_STUB } from './link-orthogonal';
import { type End, TURN_RADIUS, wayLength, elbows, straighten } from './link-turns';
import { BEND, type Bundles, CARRIED_WARMTH, type Knot, LEAST_STEP, LEAST_TRUNK, type Line, type Tree, clamp, curvedPiece, distance, junction, keptClear, leaving, outOf, setFlows, shapeOf } from './link-gather-model';

/** Relaxes the trees of the bundles: junctions move, branches merge and rewire until they rest. */

/** The share of its temperature a settling keeps at each step. */
const COOLING = 0.92;

/** Below this temperature, or when no junction moves more than `STILL` node radii, the trees are settled. */
const COLD = 0.02;

const STILL = 1e-3;

/**
 * While the trees take new shapes (lines meeting, parting, joining where they cross), the settling goes on: the
 * temperature does not fall under `REHEAT`, and the trees are not cold, so the junctions keep moving to their new
 * places and the next changes are made. A shape taken again does not: the trees then cool into the shapes they hesitate
 * between. Up to `MAX_STEPS` steps in all.
 */
const REHEAT = 0.3;

/** How much less warm each new shape keeps the settling than the one before: the trees settle, however many shapes they try. */
const REHEAT_FADE = 0.9;

/** Two junctions nearer each other than this many stubs are one: the links meet there at once, rather than in turns one after the other. */
const ONE_JUNCTION = 4;

const MAX_STEPS = 400;

/** How much more a line carrying more links may weigh: its weight is the number of links it carries to this power. Under 1, a shared line is cheaper per link: the links are drawn together. */
const FLOW_POWER = 0.5;

/** How much a junction moves onto the line from the middle of what it gathers to where it goes on, rather than to where the lines are shortest: the share of straightness against ink. */
const STRAIGHTEN = 0.9;

/**
 * How much more trees taken over hold to their shapes: lines meet only once this much nearer than `reach`, and take
 * another knot only when it makes them this much cheaper again. Cards moving a little do not have the trees branch anew.
 */
const CARRIED_HOLD = 0.7;

/**
 * One step of the settling of the trees, at their temperature, which then falls: each junction moves towards the place
 * where the lines it joins are the shortest (each weighing as the links it carries, a shared line weighing less per
 * link), out of the cards; two lines meeting at one junction that come within reach of each other meet earlier; a
 * junction left with one line goes. Returns how far the junctions moved at most; the trees are cold when it is small.
 */
export function relaxBundles(state: Bundles, budget = Infinity): number {
  if (state.cold) return 0;
  const { unit, reach } = state;
  const stub = ORTHO_STUB * unit;
  const margin = state.clearance * unit;
  // how far a junction keeps from the lines it does not join
  const lineRoom = Math.max(2 * margin, stub);
  const start = performance.now();
  for (;;) {
    // a step goes over every tree in turn, over as many frames as it takes: so much time at most each (`budget`)
    // how the trees branch before the step (any change, and the settling goes on), and the lines of every tree as they
    // stand: a junction keeps clear of those of the other trees, and of the other links
    const sweep = (state.sweep ??= { at: 0, before: branching(state), lines: state.trees.map((tree) => linesOf(tree)), moved: 0, last: false });
    while (sweep.at < state.trees.length) {
      const at = sweep.at++;
      const tree = state.trees[at];
      if (sweep.last) lastLook(state, tree, stub);
      else sweep.moved = Math.max(sweep.moved, relaxTree(state, tree, at, sweep.lines, stub, margin, lineRoom));
      if (sweep.at < state.trees.length && performance.now() - start > budget) return sweep.moved;
    }
    state.sweep = undefined;
    // the last look over: settled
    if (sweep.last) {
      state.cold = true;
      return 0;
    }
    const moved = sweep.moved;
    state.steps++;
    // a new shape: the settling goes on, warm enough for the junctions to find their places in it; a shape seen before
    // (two shapes taking turns) does not keep it going: it cools, and the trees settle in one of them
    const after = branching(state);
    const novel = after !== sweep.before && !state.seen.has(after);
    state.seen.add(after);
    state.temperature *= COOLING;
    if (novel) state.temperature = Math.max(state.temperature, (state.carried ? CARRIED_WARMTH : REHEAT) * REHEAT_FADE ** state.reheats++);
    const settled = state.steps >= MAX_STEPS || (!novel && (state.temperature < COLD || moved < STILL * unit));
    if (!settled) return moved;
    // settled: the lines still crossing (the last changes may have made some) meet where they cross, until none do, in
    // a last look over the trees
    if (reach <= 0) {
      state.cold = true;
      return moved;
    }
    state.sweep = { at: 0, before: '', lines: [], moved, last: true };
    if (performance.now() - start > budget) return moved;
  }
}

/** One step of the settling of `tree`, the `at`th of the trees (see `relaxBundles`): how far its junctions moved at most. */
function relaxTree(state: Bundles, tree: Tree, at: number, lines: readonly Line[][], stub: number, margin: number, lineRoom: number): number {
  const { unit, reach } = state;
  let moved = 0;
  const { children, carried } = shapeOf(tree);
  const others = [...state.others, ...lines.filter((_, other) => other !== at).flat()];
  for (const knot of tree.junctions) {
    if (!knot.parent) continue;
    const under = children.get(knot) ?? [];
    // the weighted middle of its neighbours (one step of Weiszfeld's): where the lines it joins are the shortest
    const neighbours = [...under.map((child) => [child, carried.get(child) ?? 1] as const), [knot.parent, carried.get(knot) ?? 1] as const];
    let [sumX, sumY, sum] = [0, 0, 0];
    for (const [other, links] of neighbours) {
      const weight = links ** FLOW_POWER / Math.max(distance(knot, other), 1e-3 * unit);
      sumX += other.x * weight;
      sumY += other.y * weight;
      sum += weight;
    }
    if (sum <= 0) continue;
    // and on the line from the middle of what it gathers to where it goes on: there, the way runs straight through it
    // instead of turning, and the lines do not zig-zag from junction to junction
    const total = under.reduce((count, child) => count + (carried.get(child) ?? 1), 0);
    const middle = under.reduce((at, child) => ({ x: at.x + (child.x * (carried.get(child) ?? 1)) / total, y: at.y + (child.y * (carried.get(child) ?? 1)) / total }), { x: 0, y: 0 });
    const straight = total > 0 ? nearestOn(knot, middle, knot.parent) : knot;
    const goal = { x: (1 - STRAIGHTEN) * (sumX / sum) + STRAIGHTEN * straight.x, y: (1 - STRAIGHTEN) * (sumY / sum) + STRAIGHTEN * straight.y };
    let [x, y] = [knot.x + (goal.x - knot.x) * state.temperature, knot.y + (goal.y - knot.y) * state.temperature];
    // then where the lines it joins, as drawn (turns and straight lines), are the shortest around there: every turn
    // lengthens a line, so the fewer and the gentler its turns, the better
    // (a search too short to matter, cold, is not made)
    if (knot.moves === 'free' && !state.orthogonal && state.temperature > LEAST_SEARCH) [x, y] = fewerTurns(knot, under, carried, x, y, ROUND_STEP * stub * state.temperature, stub);
    // clear of the other lines: pushed out of their way, across them
    [x, y] = clearOf(others, x, y, lineRoom);
    if (knot.moves === 'slides') [x, y] = knot.axis === 'y' ? [knot.x, clamp(y, knot.low!, knot.high!)] : [clamp(x, knot.low!, knot.high!), knot.y];
    else {
      // ahead of what it gathers, by a turn at least: a line leaving a card, or a layer, reaches it without turning back
      [x, y] = ahead(x, y, under, knot.parent, BEND * stub);
      // never in a card, nor in the frame of a cluster that holds none of its cards, nor too near the common end
      [x, y] = outOf(state.boxes, x, y, margin, tree);
      // and never out of the box its links stand in
      if (tree.area) [x, y] = [clamp(x, tree.area.x0 + margin, tree.area.x1 - margin), clamp(y, tree.area.y0 + margin, tree.area.y1 - margin)];
      const [dx, dy] = [x - tree.root.x, y - tree.root.y];
      const off = Math.hypot(dx, dy);
      if (off < LEAST_TRUNK * stub) {
        const [ux, uy] = off > 1e-9 ? [dx / off, dy / off] : [-tree.root.flow.x, -tree.root.flow.y];
        [x, y] = [tree.root.x + ux * LEAST_TRUNK * stub, tree.root.y + uy * LEAST_TRUNK * stub];
      }
    }
    moved = Math.max(moved, Math.hypot(x - knot.x, y - knot.y));
    [knot.x, knot.y] = [x, y];
  }
  if (reach > 0) merge(state, tree, stub);
  // the lines branch as the junctions now stand: no line loops round a junction it reaches from behind
  rewire(state, tree);
  // two lines of the tree that cross meet where they cross, rather than parting again
  if (reach > 0 && joinCrossings(state, tree, stub)) lift(tree, state.orthogonal, state.unit);
  // the junctions made or moved on the way (meeting, joining where lines cross) keep out of the cards and in their box
  // as the others do: a junction left in a card has its lines go round that card, and loop
  for (const knot of tree.junctions) if (knot.moves === 'free') [knot.x, knot.y] = keptClear(state, tree, knot.x, knot.y);
  return moved;
}

/** The last look over `tree`, settled: its lines still crossing meet where they cross, until none do. */
function lastLook(state: Bundles, tree: Tree, stub: number): void {
  for (let round = 0; round < LAST_ROUNDS && joinCrossings(state, tree, stub); round++) {
    lift(tree, state.orthogonal, state.unit);
    for (const knot of tree.junctions) if (knot.moves === 'free') [knot.x, knot.y] = keptClear(state, tree, knot.x, knot.y);
  }
}

/** How many times the settled trees are looked over for lines still crossing. */
const LAST_ROUNDS = 4;

/** How far a junction looks round itself for lines drawn shorter, in stubs, at full temperature. */
const ROUND_STEP = 1;

/** Below this temperature, the search round a junction (`fewerTurns`) would hardly move it: it is not made. */
const LEAST_SEARCH = 0.05;

/** What a turn costs a line, in stubs of length per radian: a line that turns less is worth a longer one. */
const TURN_COST = 16;

/**
 * Where a junction at (`x`, `y`) draws the lines it joins (those of `under`, and its own to its parent) the shortest, as
 * they are drawn, turns and straight lines: there, or a `step` away in one of eight ways, twice, each time closer. A line
 * that turns is longer than one that does not: the junction moves where its lines turn less.
 */
function fewerTurns(knot: Knot, under: readonly Knot[], carried: Map<Knot, number>, x: number, y: number, step: number, stub: number): [number, number] {
  const parent = knot.parent!;
  const total = under.reduce((count, child) => count + (carried.get(child) ?? 1), 0);
  if (total === 0) return [x, y];
  const middle = under.reduce((at, child) => ({ x: at.x + (child.x * (carried.get(child) ?? 1)) / total, y: at.y + (child.y * (carried.get(child) ?? 1)) / total }), { x: 0, y: 0 });
  const unitOf = (dx: number, dy: number): { x: number; y: number } | null => {
    const length = Math.hypot(dx, dy);
    return length > 1e-9 ? { x: dx / length, y: dy / length } : null;
  };
  const drawn = (a: { x: number; y: number }, from: { x: number; y: number }, b: { x: number; y: number }, to: { x: number; y: number }): number => {
    const length = distance(a, b);
    const way = wayLength(a, from, b, to, TURN_RADIUS * Math.min(BEND * stub, 0.5 * length));
    return way ? way.length + TURN_COST * stub * way.turning : 2 * length + TURN_COST * stub * Math.PI;
  };
  const cost = (px: number, py: number): number => {
    const at = { x: px, y: py };
    // the way through the junction there, as \`setFlows\` would have it: halfway between coming in and going on
    const out = unitOf(parent.x - px, parent.y - py) ?? { x: 0, y: -1 };
    const into = unitOf(px - middle.x, py - middle.y);
    const flow = (into && unitOf(into.x + out.x, into.y + out.y)) ?? out;
    let sum = (carried.get(knot) ?? 1) ** FLOW_POWER * drawn(at, flow, parent, parent.flow);
    for (const child of under) {
      // a card's own end leaves as \`leaving\` has it: halfway between out of its side and towards the junction
      let from = child.flow;
      if (child.moves === 'pinned') {
        const towards = unitOf(px - child.x, py - child.y);
        if (towards && towards.x * from.x + towards.y * from.y > 0) from = unitOf(from.x + towards.x, from.y + towards.y) ?? from;
      }
      sum += (carried.get(child) ?? 1) ** FLOW_POWER * drawn(child, from, at, flow);
    }
    return sum;
  };
  let best = { x, y, cost: cost(x, y) };
  for (let round = 0, reach = step; round < 2; round++, reach /= 2) {
    const from = { x: best.x, y: best.y };
    for (let k = 0; k < 8; k++) {
      const angle = (k * Math.PI) / 4;
      const [cx, cy] = [from.x + Math.cos(angle) * reach, from.y + Math.sin(angle) * reach];
      const value = cost(cx, cy);
      if (value < best.cost - 1e-9) best = { x: cx, y: cy, cost: value };
    }
  }
  return [best.x, best.y];
}

/** How the trees branch: each of their knots and the knot its line goes on to. */
function branching(state: Bundles): string {
  // a junction is known by the links it gathers, whatever it is called: a shape left and found again is the same shape
  return state.trees
    .map((tree) => {
      const under = new Map<Knot, number[]>();
      for (const leaf of tree.leaves) {
        for (let knot = leaf.knot.parent; knot && knot !== tree.root; knot = knot.parent) under.set(knot, [...(under.get(knot) ?? []), leaf.index]);
      }
      const leaves = tree.leaves.map((leaf) => `${leaf.index}>${leaf.knot.parent === tree.root ? 'root' : (under.get(leaf.knot.parent!) ?? []).join('.')}`);
      return [...leaves, ...[...under.values()].map((indices) => indices.join('.')).sort()].join(',');
    })
    .join('|');
}

/**
 * Where a junction at (`x`, `y`) stands once at least `room` ahead of each of the ends it gathers along the way they
 * run (a card's side, a layer's line): moved on towards its `parent`, or along that way when its parent lies across.
 */
function ahead(x: number, y: number, under: readonly Knot[], parent: Knot, room: number): [number, number] {
  for (const child of under) {
    if (child.moves === 'free') continue;
    const { x: fx, y: fy } = child.flow;
    if (fx === 0 && fy === 0) continue;
    const short = room - ((x - child.x) * fx + (y - child.y) * fy);
    if (short <= 0) continue;
    const [dx, dy] = [parent.x - x, parent.y - y];
    const length = Math.hypot(dx, dy);
    const towards = length > 1e-9 ? (dx * fx + dy * fy) / length : 0;
    // on towards the parent when that goes the way of the end, by no more than half the way left to it
    if (towards > 0.1) {
      const step = Math.min(short / towards, length / 2);
      [x, y] = [x + (dx / length) * step, y + (dy / length) * step];
    } else [x, y] = [x + fx * short, y + fy * short];
  }
  return [x, y];
}

/** The lines of a tree, each knot to its parent, straight. */
function linesOf(tree: Tree): Line[] {
  const lines: Line[] = [];
  const seen = new Set<Knot>();
  for (const leaf of tree.leaves) {
    for (let knot: Knot | null = leaf.knot; knot?.parent && !seen.has(knot); knot = knot.parent) {
      seen.add(knot);
      lines.push({ ax: knot.x, ay: knot.y, bx: knot.parent.x, by: knot.parent.y });
    }
  }
  return lines;
}

/** The point of the line from `a` to `b` nearest `p`. */
function nearestOn(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): { x: number; y: number } {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const length2 = dx * dx + dy * dy;
  const t = length2 > 1e-12 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / length2, 0, 1) : 0;
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/** Where (`x`, `y`) stands once at least `room` from each of `lines`: pushed across the nearest ones. */
function clearOf(lines: readonly Line[], x: number, y: number, room: number): [number, number] {
  for (const line of lines) {
    if (x < Math.min(line.ax, line.bx) - room || x > Math.max(line.ax, line.bx) + room || y < Math.min(line.ay, line.by) - room || y > Math.max(line.ay, line.by) + room) continue;
    const near = nearestOn({ x, y }, { x: line.ax, y: line.ay }, { x: line.bx, y: line.by });
    const [dx, dy] = [x - near.x, y - near.y];
    const off = Math.hypot(dx, dy);
    if (off >= room) continue;
    // on the line itself: across it, to the left of its way
    const [ux, uy] = off > 1e-9 ? [dx / off, dy / off] : normalLeft(line);
    [x, y] = [near.x + ux * room, near.y + uy * room];
  }
  return [x, y];
}

const normalLeft = (line: Line): [number, number] => {
  const [dx, dy] = [line.bx - line.ax, line.by - line.ay];
  const length = Math.hypot(dx, dy) || 1;
  return [-dy / length, dx / length];
};

/**
 * The lines that meet at one knot and have come within reach of each other meet earlier, at a junction of their own;
 * two junctions that came together are one; a junction left with one line goes, its line running on to its parent.
 */
function merge(state: Bundles, tree: Tree, stub: number): void {
  const { children } = shapeOf(tree);
  for (const [parent, under] of children) {
    // two lines gathered by a junction of their own already meet there: only a fan of three or more, or the lines
    // reaching the table or a layer's junction, may meet earlier
    if (under.length < 2 || (parent.moves === 'free' && under.length < 3)) continue;
    let best: { a: Knot; b: Knot; apart: number } | null = null;
    for (let i = 0; i < under.length; i++) {
      for (let j = i + 1; j < under.length; j++) {
        const apart = distance(under[i], under[j]);
        if (apart <= state.reach * (state.carried ? CARRIED_HOLD : 1) && (!best || apart < best.apart)) best = { a: under[i], b: under[j], apart };
      }
    }
    if (!best) continue;
    const { a, b } = best;
    if (a.moves === 'free' && b.moves === 'free' && best.apart < stub) {
      // two junctions at one place: one junction
      for (const child of children.get(b) ?? []) child.parent = a;
      tree.junctions.delete(b);
      b.parent = null;
      continue;
    }
    // a junction of their own, a little nearer the knot they meet at than they are
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const away = distance(middle, parent);
    const step = Math.min(LEAST_STEP * stub, away / 2);
    const at = away > 1e-9 ? { x: middle.x + ((parent.x - middle.x) * step) / away, y: middle.y + ((parent.y - middle.y) * step) / away } : middle;
    if (parent === tree.root && distance(at, parent) < LEAST_TRUNK * stub) continue;
    const knot = junction(state, tree, at);
    knot.parent = parent;
    a.parent = knot;
    b.parent = knot;
  }
  prune(tree);
}

/** How many crossings of one tree are joined on each step at most. */
const MAX_CROSSINGS = 8;

/**
 * Two lines of a tree that cross (all reaching the same table) meet where they cross: both go on from there as one, to
 * whichever of the knots they went to leaves the shorter way to the table, so long as that way passes the doors they
 * must pass (those of their boxes) and loops round neither of them.
 */
function joinCrossings(state: Bundles, tree: Tree, stub: number): boolean {
  const { orthogonal } = state;
  const { root } = tree;
  // looked over already, no line crossing, and nothing moved since but by a hair: none crosses still
  const knotsNow = [...tree.leaves.map((leaf) => leaf.knot), ...tree.junctions];
  const shape = knotsNow.map((knot) => `${knot.id}>${knot.parent?.id ?? ''}`).join(',');
  const hair = HAIR * stub;
  const { uncrossed } = tree;
  if (uncrossed?.shape === shape && knotsNow.every((knot) => {
    const was = uncrossed.at.get(knot);
    return was !== undefined && Math.abs(was.x - knot.x) < hair && Math.abs(was.y - knot.y) < hair;
  })) return false;
  const found = joinCrossingsNow(state, tree, stub, orthogonal, root);
  tree.uncrossed = found ? undefined : { shape, at: new Map(knotsNow.map((knot) => [knot, { x: knot.x, y: knot.y }] as const)) };
  return found;
}

/** How far the knots of a tree may move, in stubs, before it is looked over again for lines crossing. */
const HAIR = 0.05;

function joinCrossingsNow(state: Bundles, tree: Tree, stub: number, orthogonal: boolean, root: Knot): boolean {
  const ancestors = (knot: Knot): Knot[] => {
    const above: Knot[] = [];
    for (let at = knot.parent; at && above.length < 1000; at = at.parent) above.push(at);
    return above;
  };
  const toRoot = (knot: Knot): number => {
    let length = 0;
    for (let at: Knot = knot; at.parent && at !== root; at = at.parent) length += distance(at, at.parent);
    return length;
  };
  // a line leaving a card or a door runs on that way a turn's length at least before it may meet another
  const roomy = (knot: Knot, at: { x: number; y: number }): boolean => {
    if (knot.moves === 'free') return true;
    const { x: fx, y: fy } = knot.flow;
    const ahead = fx !== 0 || fy !== 0 ? (at.x - knot.x) * fx + (at.y - knot.y) * fy : distance(knot, at);
    return ahead >= BEND * stub - 1e-9;
  };
  /** Where `a` and `b` may meet, at or past where their lines cross: on along the line of one of them when the other has just left its card there. */
  const meeting = (a: Knot, b: Knot, crossing: { x: number; y: number }, sketches: { get: (knot: Knot) => { x: number; y: number }[] }): { x: number; y: number } | null => {
    for (const [along, other] of [[a, b], [b, a]] as const) {
      // on along the way as it is drawn, from the crossing to the knot it reaches, but its last stub
      const way = onwards(sketches.get(along)!, crossing, stub);
      for (const at of way.slice(0, -1)) {
        if (roomy(along, at) && roomy(other, at)) return distance(at, root) < LEAST_TRUNK * stub ? null : at;
      }
    }
    return null;
  };
  const tried = new Set<string>();
  let any = false;
  // each line as drawn, worked out once as long as its ends, the ways through them and the turn into its knot stay
  const drawn = new Map<Knot, { key: string; points: { x: number; y: number }[]; box: [number, number, number, number] }>();
  // how far from its straight line a line may stray as drawn: its turns, or its way round a card
  const stray = BEND * stub + state.clearance * state.unit + stub + state.boxes.reduce((most, box) => (box.frame ? most : Math.max(most, box.halfWidth, box.halfHeight)), 0);
  for (let round = 0; round < MAX_CROSSINGS; round++) {
    // the lines of the tree, each knot to its parent, as they are drawn: curves, or right angles
    const knots = [...new Set([...tree.leaves.map((leaf) => leaf.knot), ...tree.junctions])].filter((knot) => knot.parent);
    setFlows(tree, orthogonal);
    const arrivals = new Map<Knot, number>();
    for (const knot of knots) arrivals.set(knot.parent!, Math.min(arrivals.get(knot.parent!) ?? Infinity, distance(knot, knot.parent!)));
    const lineOf = (knot: Knot) => {
      const parent = knot.parent!;
      const key = [parent.id, knot.x, knot.y, knot.flow.x, knot.flow.y, parent.x, parent.y, parent.flow.x, parent.flow.y, arrivals.get(parent)].join(',');
      const known = drawn.get(knot);
      if (known?.key === key) return known;
      const points = sketch(state, tree, knot);
      let box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const at of points) box = [Math.min(box[0], at.x), Math.min(box[1], at.y), Math.max(box[2], at.x), Math.max(box[3], at.y)];
      const made = { key, points, box };
      drawn.set(knot, made);
      return made;
    };
    const sketches = { get: (knot: Knot) => lineOf(knot).points };
    /** Whether the straight lines of `a` and `b`, grown by how far a line may stray, overlap: else they cannot cross. */
    const near = (a: Knot, b: Knot): boolean =>
      Math.min(a.x, a.parent!.x) - stray <= Math.max(b.x, b.parent!.x) + stray &&
      Math.min(b.x, b.parent!.x) - stray <= Math.max(a.x, a.parent!.x) + stray &&
      Math.min(a.y, a.parent!.y) - stray <= Math.max(b.y, b.parent!.y) + stray &&
      Math.min(b.y, b.parent!.y) - stray <= Math.max(a.y, a.parent!.y) + stray;
    const overlap = (p: readonly number[], q: readonly number[]): boolean => p[0] <= q[2] && q[0] <= p[2] && p[1] <= q[3] && q[1] <= p[3];
    let joined = false;
    for (let i = 0; i < knots.length && !joined; i++) {
      for (let j = i + 1; j < knots.length && !joined; j++) {
        const [a, b] = [knots[i], knots[j]];
        // a line and the next one along already meet
        if (a.parent === b || b.parent === a || tried.has(`${a.id}\u0000${b.id}`)) continue;
        const crossing = crossingOf(a, a.parent!, b, b.parent!) ?? (near(a, b) && overlap(lineOf(a).box, lineOf(b).box) ? polylinesCross(lineOf(a).points, lineOf(b).points) : null);
        if (!crossing) continue;
        tried.add(`${a.id}\u0000${b.id}`);
        // not where a line just leaves a card or a door, with no room to turn: a little further on along the other
        const doors = [a, b].flatMap((knot) => ancestors(knot).filter((above) => above !== root && above.moves !== 'free'));
        const siblings = a.parent === b.parent;
        const at = meeting(a, b, crossing, sketches);
        // two lines reaching one knot that cross on their way meet there instead, if not right at that knot
        if (siblings) {
          // right at that knot, they meet a little before it, back towards where they come from
          const parent = a.parent!;
          let place = at;
          if (!place || distance(place, parent) < 2 * stub + 1e-9) {
            const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            const away = distance(middle, parent);
            const back = 2.5 * stub;
            place = away > back ? { x: parent.x + ((middle.x - parent.x) * back) / away, y: parent.y + ((middle.y - parent.y) * back) / away } : null;
          }
          if (!place || !roomy(a, place) || !roomy(b, place) || (parent === root && distance(place, root) < LEAST_TRUNK * stub)) {
            // no room before that knot (a card just behind it): they meet there, and the knot moves on towards the table
            const next = parent.parent;
            if (parent.moves !== 'free' || !next || distance(parent, next) < 4 * stub) continue;
            place = { x: parent.x, y: parent.y };
            const step = 2.5 * stub / distance(parent, next);
            [parent.x, parent.y] = [parent.x + (next.x - parent.x) * step, parent.y + (next.y - parent.y) * step];
          }
          const knot = junction(state, tree, place);
          knot.parent = a.parent;
          a.parent = knot;
          b.parent = knot;
          prune(tree);
          joined = any = true;
          continue;
        }
        if (!at) {
          // no room to meet on the way: one goes on to the knot the other reaches, the shorter way round
          const moves = ([[a, b.parent!], [b, a.parent!]] as const)
            .filter(([knot, parent]) => !ancestors(parent).includes(knot) && (parent === root || roomy(knot, parent)))
            .filter(([knot, parent]) => ancestors(knot).every((door) => door === root || door.moves === 'free' || door === parent || ancestors(parent).includes(door)))
            .sort(([k, p], [l, q]) => distance(k, p) - distance(k, k.parent!) - (distance(l, q) - distance(l, l.parent!)));
          if (moves.length === 0) continue;
          const [knot, parent] = moves[0];
          knot.parent = parent;
          prune(tree);
          joined = any = true;
          continue;
        }
        const options = [a.parent!, b.parent!]
          // never under either of them; through the doors both pass
          .filter((parent) => parent !== a && parent !== b && !ancestors(parent).some((above) => above === a || above === b))
          .filter((parent) => doors.every((door) => door === parent || ancestors(parent).includes(door)))
          .sort((p, q) => distance(at, p) + toRoot(p) - (distance(at, q) + toRoot(q)));
        if (options.length === 0) continue;
        const knot = junction(state, tree, at);
        knot.parent = options[0];
        a.parent = knot;
        b.parent = knot;
        joined = true;
        any = true;
      }
    }
    if (!joined) break;
  }
  return any;
}

/**
 * The line from `knot` to its parent as it is drawn (see `bundleWays`): a curve, or right angles by their simplest way
 * (round the cards only once the trees are settled).
 */
function sketch(state: Bundles, tree: Tree, knot: Knot): { x: number; y: number }[] {
  const parent = knot.parent!;
  const from = leaving(knot, parent, state.orthogonal);
  const into: End = { x: parent.x, y: parent.y, sx: -parent.flow.x, sy: -parent.flow.y };
  return state.orthogonal ? straighten(elbows(from, into, ORTHO_STUB * state.unit)) : curvedPiece(state, tree, knot, from, into);
}

/** Points every `step` along `way`, from where it passes nearest `from` on to its end (the last point included). */
function onwards(way: readonly { x: number; y: number }[], from: { x: number; y: number }, step: number): { x: number; y: number }[] {
  let [best, start, near] = [Infinity, 0, way[0]];
  for (let at = 0; at + 1 < way.length; at++) {
    const point = nearestOn(from, way[at], way[at + 1]);
    const off = distance(point, from);
    if (off < best) [best, start, near] = [off, at, point];
  }
  const points = [near];
  let [left, here] = [step, near];
  for (let at = start + 1; at < way.length; at++) {
    let length = distance(here, way[at]);
    while (length >= left) {
      const t = left / length;
      here = { x: here.x + (way[at].x - here.x) * t, y: here.y + (way[at].y - here.y) * t };
      points.push(here);
      length -= left;
      left = step;
    }
    left -= length;
    here = way[at];
  }
  points.push(way[way.length - 1]);
  return points;
}

/** Where two ways first cross, away from their ends; null if they do not. */
function polylinesCross(a: readonly { x: number; y: number }[], b: readonly { x: number; y: number }[]): { x: number; y: number } | null {
  for (let i = 0; i + 1 < a.length; i++) {
    for (let j = 0; j + 1 < b.length; j++) {
      const at = crossingOf(a[i], a[i + 1], b[j], b[j + 1]);
      if (at) return at;
    }
  }
  return null;
}

/** Where the line from `a` to `b` crosses the line from `c` to `d`, away from their ends; null if they do not. */
function crossingOf(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }, d: { x: number; y: number }): { x: number; y: number } | null {
  const [rx, ry, sx, sy] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
  const denominator = rx * sy - ry * sx;
  if (Math.abs(denominator) < 1e-12) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denominator;
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / denominator;
  const edge = 1e-3;
  if (t <= edge || t >= 1 - edge || u <= edge || u >= 1 - edge) return null;
  return { x: a.x + rx * t, y: a.y + ry * t };
}

/**
 * A junction with one line under it, or none, is no junction: its line runs on to its parent. Nor is one hardly apart
 * from its parent (nearer than `near`): its lines go on to that parent, one junction where there were two.
 */
function prune(tree: Tree, near = 0): void {
  // a line whose junction is gone goes on to the next one still there, or to the table
  const alive = (knot: Knot | null): boolean => knot === tree.root || (knot !== null && tree.junctions.has(knot));
  for (const knot of [...tree.leaves.map((leaf) => leaf.knot), ...tree.junctions]) {
    for (let guard = 0; guard < 1000 && !alive(knot.parent); guard++) knot.parent = knot.parent?.parent ?? tree.root;
  }
  const { children } = shapeOf(tree);
  for (const knot of [...tree.junctions]) {
    if (knot.moves !== 'free') continue;
    const under = children.get(knot) ?? [];
    const merged = knot.parent !== null && knot.parent.moves === 'free' && distance(knot, knot.parent) < near;
    if (under.length <= 1 || !knot.parent || merged) {
      for (const child of under) child.parent = knot.parent;
      tree.junctions.delete(knot);
    }
  }
}

/** How much a line reaching a knot from behind (against the way the knot runs on), or leaving its own knot backwards, costs: it would loop. */
const LOOP_COST = 4;

/** How far a line may go against the way it should (a share of its length, both ends counted) before it is taken for a loop. */
const BACKWARDS = 0.2;

/** How much cheaper another parent must make a line for it to be taken: no knot hesitating between two from step to step. */
const REWIRE_GAIN = 0.9;

/**
 * Updates how the lines of a tree branch, as its junctions move: a line that would reach its junction from behind
 * (and loop round it) goes on to the next one towards the table; then each line takes the knot it reaches the cheapest
 * (as long as it weighs, and without coming from behind or leaving backwards), provided that is clearly cheaper and that
 * it still passes the doors it must (those of its box, of the table's box); then the junctions left with one line go.
 */
/** How a line from `knot` to `parent` goes against the way it should: reaching the parent against the way it runs on, or leaving the knot against the way it must leave (a share of its length, both ends counted). */
function backwards(tree: Tree, knot: Knot, parent: Knot): number {
  const [dx, dy] = [parent.x - knot.x, parent.y - knot.y];
  const length = Math.hypot(dx, dy);
  if (length < 1e-9) return 0;
  const into = parent === tree.root ? 0 : (dx * parent.flow.x + dy * parent.flow.y) / length;
  const out = knot.moves === 'free' ? 0 : (dx * knot.flow.x + dy * knot.flow.y) / length;
  // and, where no card's side tells the way (a tree reaching a plain node, or a line from one), going away from the
  // node every line of the tree is to reach: a line goes on towards it, never back
  const plain = (tree.root.flow.x === 0 && tree.root.flow.y === 0) || (knot.moves === 'pinned' && knot.flow.x === 0 && knot.flow.y === 0);
  const away = plain ? (distance(parent, tree.root) - distance(knot, tree.root)) / length : 0;
  return Math.max(0, -into) + Math.max(0, -out) + Math.max(0, away);
}

/**
 * Whether a line from `knot` has no room to reach the junction `parent`: a card, or a door, must stand far enough
 * behind it along the way the line leaves it for the line to turn; any knot far enough behind it along the way it runs
 * on for the line to come into it.
 */
function tooNear(knot: Knot, parent: Knot, unit: number): boolean {
  if (parent.moves !== 'free') return false;
  const [dx, dy] = [parent.x - knot.x, parent.y - knot.y];
  const leaving = knot.moves !== 'free' && (knot.flow.x !== 0 || knot.flow.y !== 0) && dx * knot.flow.x + dy * knot.flow.y < BEND * ORTHO_STUB * unit - 1e-9;
  const coming = (parent.flow.x !== 0 || parent.flow.y !== 0) && dx * parent.flow.x + dy * parent.flow.y < ORTHO_STUB * unit - 1e-9;
  return leaving || coming;
}

/**
 * A line reaching its junction from behind, leaving its card backwards to reach it, or with no room to turn before it,
 * goes on to the next junction towards the table; then the junctions left with one line go. Again, as the junctions
 * that run on elsewhere then run another way, until nothing changes: no line of the tree loops.
 */
function lift(tree: Tree, orthogonal: boolean, unit: number): void {
  for (let round = 0; round < 8; round++) {
    setFlows(tree, orthogonal);
    let changed = false;
    for (const knot of [...tree.leaves.map((leaf) => leaf.knot), ...tree.junctions]) {
      for (let guard = 0; guard < 16 && knot.parent && knot.parent !== tree.root && knot.parent.moves === 'free'; guard++) {
        if (backwards(tree, knot, knot.parent) <= BACKWARDS && !tooNear(knot, knot.parent, unit)) break;
        knot.parent = knot.parent.parent;
        changed = true;
      }
    }
    const before = tree.junctions.size;
    prune(tree, ONE_JUNCTION * ORTHO_STUB * unit);
    if (!changed && tree.junctions.size === before) break;
  }
  setFlows(tree, orthogonal);
}

function rewire(state: Bundles, tree: Tree): void {
  const { root } = tree;
  const ancestors = (knot: Knot): Knot[] => {
    const above: Knot[] = [];
    for (let at = knot.parent; at && above.length < 1000; at = at.parent) above.push(at);
    return above;
  };
  const near = ONE_JUNCTION * ORTHO_STUB * state.unit;
  lift(tree, state.orthogonal, state.unit);

  // each line takes the knot it reaches the cheapest, when that is clearly cheaper
  const { carried } = shapeOf(tree);
  const cost = (knot: Knot, parent: Knot): number => {
    const length = distance(knot, parent);
    return (carried.get(knot) ?? 1) ** FLOW_POWER * length * (1 + LOOP_COST * backwards(tree, knot, parent));
  };
  for (const knot of [...tree.leaves.map((leaf) => leaf.knot), ...tree.junctions]) {
    if (!knot.parent || (knot.moves !== 'free' && knot.moves !== 'pinned')) continue;
    // the doors it passes now, it must still pass
    const doors = ancestors(knot).filter((above) => above !== root && above.moves !== 'free');
    let best = knot.parent;
    let bestCost = cost(knot, knot.parent) * (state.carried ? REWIRE_GAIN * CARRIED_HOLD : REWIRE_GAIN);
    for (const candidate of [root, ...tree.junctions]) {
      if (candidate === knot || candidate === knot.parent || !candidate.parent && candidate !== root) continue;
      const above = ancestors(candidate);
      // never under itself; through the same doors; never reached from behind, nor by leaving backwards
      if (above.includes(knot) || !doors.every((door) => door === candidate || above.includes(door))) continue;
      if (candidate !== root && (backwards(tree, knot, candidate) > BACKWARDS || tooNear(knot, candidate, state.unit))) continue;
      const value = cost(knot, candidate);
      if (value < bestCost) [best, bestCost] = [candidate, value];
    }
    knot.parent = best;
  }
  prune(tree, near);
  lift(tree, state.orthogonal, state.unit);
}

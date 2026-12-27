import { ORTHO_STUB } from './link-orthogonal';
import { TURN_RADIUS, wayLength } from './link-turns';
import { BEND, type Bundles, type Knot, LEAST_TRUNK, type Line, type Tree, clamp, distance, keptClear, outOf, shapeOf, CARRIED_WARMTH, FLOW_POWER, nearestOn } from './link-gather-model';
import { joinCrossings } from './link-gather-uncross';
import { lift, merge, rewire } from './link-gather-rewire';

/** Settles the trees of the bundles: their junctions move until the lines rest. */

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

const MAX_STEPS = 400;

/** How much a junction moves onto the line from the middle of what it gathers to where it goes on, rather than to where the lines are shortest: the share of straightness against ink. */
const STRAIGHTEN = 0.9;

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
export function ahead(x: number, y: number, under: readonly Knot[], parent: Knot, room: number): [number, number] {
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

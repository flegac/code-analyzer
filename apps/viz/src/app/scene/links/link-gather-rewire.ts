import { ORTHO_STUB } from './link-orthogonal';
import { BEND, type Bundles, type Knot, LEAST_STEP, LEAST_TRUNK, type Tree, distance, junction, setFlows, shapeOf, FLOW_POWER, ONE_JUNCTION } from './link-gather-model';

/** How a tree branches: junctions merged or pruned, and knots moved to a cheaper parent. */

/**
 * How much more trees taken over hold to their shapes: lines meet only once this much nearer than `reach`, and take
 * another knot only when it makes them this much cheaper again. Cards moving a little do not have the trees branch anew.
 */
const CARRIED_HOLD = 0.7;

/**
 * The lines that meet at one knot and have come within reach of each other meet earlier, at a junction of their own;
 * two junctions that came together are one; a junction left with one line goes, its line running on to its parent.
 */
export function merge(state: Bundles, tree: Tree, stub: number): void {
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

/**
 * A junction with one line under it, or none, is no junction: its line runs on to its parent. Nor is one hardly apart
 * from its parent (nearer than `near`): its lines go on to that parent, one junction where there were two.
 */
export function prune(tree: Tree, near = 0): void {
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
export function lift(tree: Tree, orthogonal: boolean, unit: number): void {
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

export function rewire(state: Bundles, tree: Tree): void {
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

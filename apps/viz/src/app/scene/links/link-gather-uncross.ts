import { ORTHO_STUB } from './link-orthogonal';
import { type End, elbows, straighten } from './link-turns';
import { BEND, type Bundles, type Knot, LEAST_TRUNK, type Tree, curvedPiece, distance, junction, leaving, setFlows, nearestOn } from './link-gather-model';
import { prune } from './link-gather-rewire';

/** Lines of one tree that cross are made to meet where they cross. */

/** How many crossings of one tree are joined on each step at most. */
const MAX_CROSSINGS = 8;

/**
 * Two lines of a tree that cross (all reaching the same table) meet where they cross: both go on from there as one, to
 * whichever of the knots they went to leaves the shorter way to the table, so long as that way passes the doors they
 * must pass (those of their boxes) and loops round neither of them.
 */
export function joinCrossings(state: Bundles, tree: Tree, stub: number): boolean {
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

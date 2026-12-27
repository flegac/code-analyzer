/**
 * The cards of a cluster of a data model set down freely in a plane, rather than in the cells of a grid: each where the
 * cards it is linked to pull it, none overlapping another, the links crossing as little as can be found.
 *
 * Two starts: the grid (the linked cards near one another, every card in a cell), and the graph drawn by stress
 * majorization (each pair of cards as far apart as the links between them, which shows the shape of the graph). The
 * cards that overlap, room between them included, are pushed apart; then the links that still cross are untangled:
 * two cards swapped, or one card moved to the middle of those it is linked to, whenever that leaves fewer crossings
 * and no overlap.
 */

/** A card to set down: its size and where it starts, the grid having put it there. */
export interface FreeCard {
  id: string;
  width: number;
  height: number;
  x: number;
  y: number;
}

/** The free layouts of a cluster (see `freeLayouts`): where the middle of each card stands, in each; null where none was found. */
export interface FreeLayouts {
  /** The shape of the graph, drawn by stress majorization. */
  shape: Map<string, { x: number; y: number }> | null;
  /** The grid, untangled. */
  untangled: Map<string, { x: number; y: number }> | null;
}

/** A link between two cards, weighing as many references as it stands for. */
export interface FreeLink {
  source: string;
  target: string;
  weight: number;
}

/** Rounds pushing apart the cards that overlap, at most. */
const FINAL_ROUNDS = 3000;
/** Rounds of untangling, and how much work they may take (pairs of links compared) in all. */
const UNTANGLE_ROUNDS = 6;
const UNTANGLE_WORK = 3e7;
/** Beyond this many cards, the cluster keeps its grid: the settling compares every pair of cards. */
export const MOST_FREE_CARDS = 400;

/**
 * Ways of setting down the cards of `cards` freely, `gap` kept between any two: as stress majorization draws the
 * graph, and from the grid they stand on; untangled both. The one to keep is the caller's to choose, by the crossings
 * and the room each takes. None when there are too few cards, or too many.
 */
export function freeLayouts(cards: readonly FreeCard[], links: readonly FreeLink[], gap: number): FreeLayouts {
  const count = cards.length;
  if (count < 3 || count > MOST_FREE_CARDS) return { shape: null, untangled: null };
  const index = new Map(cards.map((card, at) => [card.id, at] as const));
  let xs = Float64Array.from(cards, (card) => card.x);
  let ys = Float64Array.from(cards, (card) => card.y);
  const halfW = Float64Array.from(cards, (card) => card.width / 2 + gap / 2);
  const halfH = Float64Array.from(cards, (card) => card.height / 2 + gap / 2);
  const wired = links
    .map((link) => ({ a: index.get(link.source), b: index.get(link.target), weight: link.weight }))
    .filter((link): link is { a: number; b: number; weight: number } => link.a !== undefined && link.b !== undefined && link.a !== link.b);
  // the length a link would have: its cards side by side, the room between them left for the links
  const length = (a: number, b: number): number => Math.hypot(halfW[a] + halfW[b], halfH[a] + halfH[b]) * 0.75;
  const separate = (rounds: number): boolean => {
    for (let round = 0; round < rounds; round++) {
      let moved = false;
      for (let a = 0; a < count; a++)
        for (let b = a + 1; b < count; b++) {
          const [dx, dy] = [xs[b] - xs[a], ys[b] - ys[a]];
          const [overX, overY] = [halfW[a] + halfW[b] - Math.abs(dx), halfH[a] + halfH[b] - Math.abs(dy)];
          if (overX <= 0 || overY <= 0) continue;
          moved = true;
          // apart along the way they overlap the least, half each
          if (overX < overY) {
            const push = (overX / 2 + 1e-6) * (Math.sign(dx) || (a < b ? 1 : -1));
            xs[a] -= push;
            xs[b] += push;
          } else {
            const push = (overY / 2 + 1e-6) * (Math.sign(dy) || (a < b ? 1 : -1));
            ys[a] -= push;
            ys[b] += push;
          }
        }
      if (!moved) return true;
    }
    return false;
  };

  const layouts: FreeLayouts = { shape: null, untangled: null };
  // the shape of the graph first, the grid untangled next: the caller prefers the first that serves
  for (const shape of ['stress', 'grid'] as const) {
    [xs, ys] = [Float64Array.from(cards, (card) => card.x), Float64Array.from(cards, (card) => card.y)];
    if (shape === 'stress') stress(xs, ys, wired, length);
    // apart, room between them kept; then the links untangled
    if (!separate(FINAL_ROUNDS)) continue;
    untangle(xs, ys, halfW, halfH, wired);
    // drawn together: each card nearer those it is linked to, off any line it stood on, then all of them nearer the
    // middle, closing the room left empty, as long as that crosses no more
    tighten(xs, ys, wired, separate, 'links');
    tighten(xs, ys, wired, separate, 'middle');
    layouts[shape === 'stress' ? 'shape' : 'untangled'] = new Map(cards.map((card, at) => [card.id, { x: xs[at], y: ys[at] }] as const));
  }
  return layouts;
}

/**
 * Stress majorization: each pair of cards drawn as far apart as the links between them make them in the graph (the
 * fewest links from the one to the other, each `length` long), the nearer pairs weighing the most. Laid out so, the
 * graph shows its shape: the cards linked closely stand together, the far ones apart, and the links cross little.
 */
function stress(xs: Float64Array, ys: Float64Array, wired: readonly { a: number; b: number }[], length: (a: number, b: number) => number): void {
  const count = xs.length;
  // the fewest links between each pair of cards, breadth first from each
  const near: number[][] = Array.from({ length: count }, () => []);
  for (const { a, b } of wired) {
    near[a].push(b);
    near[b].push(a);
  }
  const hops = new Int32Array(count * count).fill(-1);
  for (let from = 0; from < count; from++) {
    const queue = [from];
    hops[from * count + from] = 0;
    for (let head = 0; head < queue.length; head++) {
      const at = queue[head];
      for (const next of near[at])
        if (hops[from * count + next] < 0) {
          hops[from * count + next] = hops[from * count + at] + 1;
          queue.push(next);
        }
    }
  }
  const unitLength = wired.length > 0 ? wired.reduce((sum, { a, b }) => sum + length(a, b), 0) / wired.length : 1;
  const most = Math.max(1, ...hops);
  const ideal = (a: number, b: number): number => (hops[a * count + b] < 0 ? most + 1 : hops[a * count + b]) * unitLength;
  for (let round = 0; round < STRESS_ROUNDS; round++) {
    for (let a = 0; a < count; a++) {
      let [sx, sy, sw] = [0, 0, 0];
      for (let b = 0; b < count; b++) {
        if (a === b) continue;
        const d = ideal(a, b);
        const w = 1 / (d * d);
        const [dx, dy] = [xs[a] - xs[b], ys[a] - ys[b]];
        const now = Math.hypot(dx, dy) || 1e-6;
        sx += w * (xs[b] + (d * dx) / now);
        sy += w * (ys[b] + (d * dy) / now);
        sw += w;
      }
      [xs[a], ys[a]] = [sx / sw, sy / sw];
    }
  }
}

/** Rounds of stress majorization. */
const STRESS_ROUNDS = 120;

/** Steps drawing the linked cards together, how far each card goes towards those it is linked to on each, and rounds pushing apart those that then overlap. */
const TIGHTEN_STEPS = 40;
const TIGHTEN_PULL = 0.3;
const TIGHTEN_ROUNDS = 30;
/** How far each card goes towards the middle of the cluster on each step of gathering them. */
const GATHER_PULL = 0.08;

/** How many times the links cross, each pair weighing as the references they stand for. */
function crossingsAll(xs: Float64Array, ys: Float64Array, wired: readonly { a: number; b: number; weight: number }[]): number {
  let total = 0;
  for (let i = 0; i < wired.length; i++)
    for (let j = i + 1; j < wired.length; j++) {
      const [one, two] = [wired[i], wired[j]];
      if (one.a === two.a || one.a === two.b || one.b === two.a || one.b === two.b) continue;
      if (cross(xs[one.a], ys[one.a], xs[one.b], ys[one.b], xs[two.a], ys[two.a], xs[two.b], ys[two.b])) total += one.weight * two.weight;
    }
  return total;
}

/**
 * The linked cards drawn together: each moves a share of the way to the middle of those it is linked to (`links`), or
 * of them all (`middle`), then the cards that overlap are pushed apart, step after step. The links get shorter and the cards leave the lines and rows
 * they stood on, closing up as their links ask. The last step where no card overlaps and the links cross no more than
 * before is kept.
 */
function tighten(xs: Float64Array, ys: Float64Array, wired: readonly { a: number; b: number; weight: number }[], separate: (rounds: number) => boolean, towards: 'links' | 'middle'): void {
  const count = xs.length;
  const near: { at: number; weight: number }[][] = Array.from({ length: count }, () => []);
  for (const { a, b, weight } of wired) {
    near[a].push({ at: b, weight });
    near[b].push({ at: a, weight });
  }
  const before = crossingsAll(xs, ys, wired);
  // the last state as good as the first: no overlap, no more crossings
  const [keptX, keptY] = [xs.slice(), ys.slice()];
  for (let step = 0; step < TIGHTEN_STEPS; step++) {
    const [nextX, nextY] = [xs.slice(), ys.slice()];
    if (towards === 'middle') {
      const [mx, my] = [xs.reduce((sum, x) => sum + x, 0) / count, ys.reduce((sum, y) => sum + y, 0) / count];
      for (let card = 0; card < count; card++) [nextX[card], nextY[card]] = [xs[card] + (mx - xs[card]) * GATHER_PULL, ys[card] + (my - ys[card]) * GATHER_PULL];
    } else for (let card = 0; card < count; card++) {
      const total = near[card].reduce((sum, { weight }) => sum + weight, 0);
      if (total === 0) continue;
      const mx = near[card].reduce((sum, { at, weight }) => sum + xs[at] * weight, 0) / total;
      const my = near[card].reduce((sum, { at, weight }) => sum + ys[at] * weight, 0) / total;
      [nextX[card], nextY[card]] = [xs[card] + (mx - xs[card]) * TIGHTEN_PULL, ys[card] + (my - ys[card]) * TIGHTEN_PULL];
    }
    xs.set(nextX);
    ys.set(nextY);
    if (separate(TIGHTEN_ROUNDS) && crossingsAll(xs, ys, wired) <= before) {
      keptX.set(xs);
      keptY.set(ys);
    }
  }
  xs.set(keptX);
  ys.set(keptY);
}

/** Whether the pieces from `a` to `b` and from `c` to `d` cross, their ends apart. */
function cross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const side = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
  return side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0 && side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0;
}

/**
 * Fewer crossings: cards swapped two by two, or moved to the middle of those they are linked to, whenever the links
 * of the cards moved then cross fewer others (each weighing as it stands for) and no card overlaps another.
 */
function untangle(xs: Float64Array, ys: Float64Array, halfW: Float64Array, halfH: Float64Array, wired: readonly { a: number; b: number; weight: number }[]): void {
  const count = xs.length;
  const linksOf: number[][] = Array.from({ length: count }, () => []);
  wired.forEach((link, at) => {
    linksOf[link.a].push(at);
    linksOf[link.b].push(at);
  });
  let work = UNTANGLE_WORK;
  /** How much the links of the cards `moved` cross the others, as the cards stand. */
  const crossingsOf = (moved: readonly number[]): number => {
    const mine = new Set(moved.flatMap((card) => linksOf[card]));
    let total = 0;
    for (const at of mine) {
      const one = wired[at];
      for (let other = 0; other < wired.length; other++) {
        if (mine.has(other) && other <= at) continue;
        const two = wired[other];
        if (one.a === two.a || one.a === two.b || one.b === two.a || one.b === two.b) continue;
        if (cross(xs[one.a], ys[one.a], xs[one.b], ys[one.b], xs[two.a], ys[two.a], xs[two.b], ys[two.b])) total += one.weight * two.weight;
      }
    }
    work -= mine.size * wired.length;
    return total;
  };
  const free = (card: number): boolean => {
    for (let other = 0; other < count; other++) {
      if (other === card) continue;
      if (Math.abs(xs[other] - xs[card]) < halfW[other] + halfW[card] && Math.abs(ys[other] - ys[card]) < halfH[other] + halfH[card]) return false;
    }
    return true;
  };
  for (let round = 0; round < UNTANGLE_ROUNDS && work > 0; round++) {
    let better = false;
    // a card to the middle of those it is linked to, or as near it as it fits (on the way from where it stands)
    for (let card = 0; card < count && work > 0; card++) {
      const neighbours = linksOf[card].map((at) => (wired[at].a === card ? wired[at].b : wired[at].a));
      if (neighbours.length === 0) continue;
      const before = crossingsOf([card]);
      if (before === 0) continue;
      const [x0, y0] = [xs[card], ys[card]];
      const [mx, my] = [neighbours.reduce((sum, at) => sum + xs[at], 0) / neighbours.length, neighbours.reduce((sum, at) => sum + ys[at], 0) / neighbours.length];
      let kept = false;
      for (const share of [1, 0.75, 0.5, 0.25]) {
        [xs[card], ys[card]] = [x0 + (mx - x0) * share, y0 + (my - y0) * share];
        if (free(card) && crossingsOf([card]) < before) {
          kept = better = true;
          break;
        }
      }
      if (!kept) [xs[card], ys[card]] = [x0, y0];
    }
    // two cards trading places
    for (let a = 0; a < count && work > 0; a++)
      for (let b = a + 1; b < count && work > 0; b++) {
        if (linksOf[a].length === 0 && linksOf[b].length === 0) continue;
        const before = crossingsOf([a, b]);
        if (before === 0) continue;
        [xs[a], xs[b], ys[a], ys[b]] = [xs[b], xs[a], ys[b], ys[a]];
        if (free(a) && free(b) && crossingsOf([a, b]) < before) {
          better = true;
          continue;
        }
        [xs[a], xs[b], ys[a], ys[b]] = [xs[b], xs[a], ys[b], ys[a]];
      }
    if (!better) break;
  }
}

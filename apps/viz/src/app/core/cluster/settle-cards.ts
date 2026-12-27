/**
 * Sets the few cards of a cluster, as the screen shows them, where forces leave them: how compact the cluster is, and
 * so how big its cards are shown, comes from the balance of attraction and repulsion. They never lie on one another.
 */

export interface Card {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Point {
  x: number;
  y: number;
}

/** More cards than this fill their sphere on their own. */
export const FEW_CARDS = 40;
const STEPS = 250;
const STEP = 0.08;
/** The push between two cards, against a pull to the middle of 1: the higher, the looser they rest. */
const REPULSION = 0.25;
/** The pull between two cards using one another, shared among the uses of the busiest one. */
const ATTRACTION = 0.5;
const PASSES = 30;

/** The radius of the circle round the origin holding the cards at `at`. */
export const reachOf = (cards: readonly Card[], at: readonly Point[]): number =>
  Math.max(0, ...cards.map((card, i) => Math.hypot(Math.abs(at[i].x) + card.width / 2, Math.abs(at[i].y) + card.height / 2)));

/** `at` moved so that what the cards cover is centred on the origin: no room is lost on one side. */
export function centred(cards: readonly Card[], at: readonly Point[]): Point[] {
  const middle = (axis: 'x' | 'y', size: 'width' | 'height'): number =>
    cards.length === 0 ? 0 : (Math.min(...cards.map((card, i) => at[i][axis] - card[size] / 2)) + Math.max(...cards.map((card, i) => at[i][axis] + card[size] / 2))) / 2;
  const [x, y] = [middle('x', 'width'), middle('y', 'height')];
  return at.map((point) => ({ x: point.x - x, y: point.y - y }));
}

/** Pushes apart the cards lying on each other: they cannot, whatever the forces say. */
function apart(cards: readonly Card[], at: Point[]): void {
  for (let pass = 0; pass < PASSES; pass++) {
    let moved = false;
    for (let i = 0; i < cards.length; i++) {
      for (let j = i + 1; j < cards.length; j++) {
        const [dx, dy] = [at[j].x - at[i].x, at[j].y - at[i].y];
        const overX = (cards[i].width + cards[j].width) / 2 - Math.abs(dx);
        const overY = (cards[i].height + cards[j].height) / 2 - Math.abs(dy);
        if (overX <= 1e-6 || overY <= 1e-6) continue;
        moved = true;
        // each gives way by half, along the way that takes the least
        const along = overX < overY ? 'x' : 'y';
        const half = (Math.min(overX, overY) / 2) * ((along === 'x' ? dx : dy) < 0 ? -1 : 1);
        at[i][along] -= half;
        at[j][along] += half;
      }
    }
    if (!moved) return;
  }
}

/**
 * Where the cards come to rest, around the same origin: a pull to the middle and between those using one another
 * (`uses`, by index), against the push of each on the others, scaled by `repulsion` (1: as compact as usual).
 */
export function settleCards(cards: readonly Card[], uses: readonly (readonly [number, number])[], repulsion: number): Point[] {
  const at = centred(cards, cards);
  if (cards.length > FEW_CARDS || cards.length < 2) return at;
  const degree = cards.map(() => 0);
  for (const [a, b] of uses) {
    degree[a]++;
    degree[b]++;
  }
  const size = cards.reduce((sum, card) => sum + card.width + card.height, 0) / (2 * cards.length);
  const push = REPULSION * repulsion * size * size;
  for (let step = 0; step < STEPS; step++) {
    const force = at.map((point) => ({ x: -point.x, y: -point.y }));
    for (let i = 0; i < cards.length; i++) {
      for (let j = i + 1; j < cards.length; j++) {
        // the same push every way, so that the cluster is round: the shapes only matter when two cards would cover
        let [dx, dy] = [at[j].x - at[i].x, at[j].y - at[i].y];
        if (dx === 0 && dy === 0) [dx, dy] = [Math.cos(i + j), Math.sin(i + j)];
        const distance = Math.max(0.1, (dx * dx + dy * dy) / (size * size));
        const [x, y] = [(push * dx) / (size * size) / distance, (push * dy) / (size * size) / distance];
        force[i].x -= x;
        force[i].y -= y;
        force[j].x += x;
        force[j].y += y;
      }
    }
    for (const [a, b] of uses) {
      const pull = ATTRACTION / Math.max(degree[a], degree[b]);
      const [x, y] = [(at[b].x - at[a].x) * pull, (at[b].y - at[a].y) * pull];
      force[a].x += x;
      force[a].y += y;
      force[b].x -= x;
      force[b].y -= y;
    }
    // ever smaller steps, so that the cards come to rest
    const move = STEP * (1 - step / STEPS);
    at.forEach((point, i) => {
      point.x += force[i].x * move;
      point.y += force[i].y * move;
    });
    apart(cards, at);
  }
  return centred(cards, at);
}

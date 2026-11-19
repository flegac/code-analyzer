import type { Point } from '../cluster/cluster-bounds';
import { crossesBox } from '../cluster/segment-box';

/** A cluster, or a card in none, as the circle holding its cards, which keep their places in it. */
export interface Disc {
  id: string;
  radius: number;
  /** Where each card stands from the middle of the circle. */
  offsets: Map<string, Point>;
  x: number;
  y: number;
}

/** What may be done to the cards of a circle, besides moving it: turn them round its middle, mirror them top to bottom, and take one another's places. */
export interface DiscFreedom {
  /** The angles the cards are tried turned by, besides mirrors (0: mirrors only; 4 quarter turns keep a grid). */
  turns: number;
  /** Whether the cards of a ring may take one another's places, the card nearest the middle keeping it (see `orderRings`). */
  order?: boolean;
}

/** A reference, from the card of a table to the card of the table it leads to. */
export interface UntangledLink {
  source: string;
  target: string;
  weight?: number;
  /**
   * The end that is none of the cards lies far that way along x (-1 left, 1 right): the link leads to a table laid out
   * apart (in another box), which the cards are to leave the way clear to.
   */
  away?: number;
}

/** What a link crossing a card costs, against a link as long as a card is wide. */
const OVER_CARD = 8;
/** What a link leaving its card back over it costs: its target stands above or under it, not beside it. */
const BACKWARDS = 8;
/** What two links crossing cost. */
const CROSSING = 3;
/** Rounds of moves tried on every circle. */
const ROUNDS = 6;
/** Directions tried around a circle for another one to touch it. */
const TANGENT_STEPS = 24;
/** Circles nearest each one linked to, against which a circle is tried. */
const NEAREST = 6;
/** Beyond this much work (pieces of links checked) the circles stay where they are. */
const BUDGET = 4e7;

interface Card {
  id: string;
  disc: number;
  ox: number;
  oy: number;
  halfWidth: number;
  halfHeight: number;
}

/**
 * Moves, mirrors and turns the circles set down apart so that the links between their cards are drawn the best they
 * can be: crossing the fewest cards and one another, none leaving its card back over it, as short as they can be. A
 * move is kept only when it costs less and no circle overlaps another, `gap` kept between them.
 */
export function untangle(
  discs: Disc[],
  links: readonly UntangledLink[],
  sizeOf: (id: string) => { width: number; height: number },
  gap: number,
  freedom: DiscFreedom,
): void {
  if (discs.length < 2 && !freedom.turns) return;
  const cards: Card[] = [];
  const cardIndex = new Map<string, number>();
  discs.forEach((disc, at) => {
    for (const [id, offset] of disc.offsets) {
      const { width, height } = sizeOf(id);
      cardIndex.set(id, cards.length);
      cards.push({ id, disc: at, ox: offset.x, oy: offset.y, halfWidth: width / 2, halfHeight: height / 2 });
    }
  });
  const widths = cards.map((card) => 2 * card.halfWidth).sort((a, b) => a - b);
  // the ends far away: a point on either side, well beyond the circles
  const far = 20 * Math.max(1, ...discs.map((disc) => Math.hypot(disc.x, disc.y) + disc.radius));
  const farEnd = (away: number): number => {
    const id = `\u0000beyond:${Math.sign(away)}`;
    if (!cardIndex.has(id)) {
      cardIndex.set(id, cards.length);
      cards.push({ id, disc: -1, ox: Math.sign(away) * far, oy: 0, halfWidth: 0, halfHeight: 0 });
    }
    return cardIndex.get(id)!;
  };
  const endOf = (id: string, away: number | undefined): number | undefined => cardIndex.get(id) ?? (away ? farEnd(away) : undefined);
  const edges = links
    .map((link) => ({ s: endOf(link.source, link.away), t: endOf(link.target, link.away), weight: link.weight ?? 1, far: (link.away ?? 0) !== 0 }))
    .filter((edge): edge is { s: number; t: number; weight: number; far: boolean } => edge.s !== undefined && edge.t !== undefined && edge.s !== edge.t);
  if (edges.length === 0) return;
  const lengthUnit = Math.max(1e-9, widths[Math.floor(widths.length / 2)]);
  const margin = 0.05 * lengthUnit;

  const cardsOf = discs.map(() => [] as number[]);
  cards.forEach((card, at) => card.disc >= 0 && cardsOf[card.disc].push(at));
  const edgesOf = discs.map(() => [] as number[]);
  edges.forEach((edge, at) => {
    const [a, b] = [cards[edge.s].disc, cards[edge.t].disc];
    if (a >= 0) edgesOf[a].push(at);
    if (b >= 0 && b !== a) edgesOf[b].push(at);
  });

  // a far end stands still
  const x = (card: number) => (cards[card].disc < 0 ? 0 : discs[cards[card].disc].x) + cards[card].ox;
  const y = (card: number) => (cards[card].disc < 0 ? 0 : discs[cards[card].disc].y) + cards[card].oy;
  // a link leaves its source from the side facing its target (the row of its key) and reaches the target by its side
  // facing the source, or by the same side when one card stands above the other (see `linkSpan`)
  const ends = new Float64Array(4 * edges.length);
  const place = (edge: number): void => {
    const { s, t } = edges[edge];
    const [sx, tx] = [x(s), x(t)];
    const side = Math.sign(tx - sx) || 1;
    const [fromX, fromY, ty] = [sx + side * cards[s].halfWidth, y(s), y(t)];
    ends[4 * edge] = fromX;
    ends[4 * edge + 1] = fromY;
    // as drawn: aiming at the middle of the card it reaches, stopping at its border
    const [dx, dy] = [tx - fromX, ty - fromY];
    const length = Math.hypot(dx, dy);
    const { halfWidth, halfHeight } = cards[t];
    const reach = length < 1e-9 ? 0 : Math.min(Math.abs(dx) > 1e-12 ? (halfWidth * length) / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-12 ? (halfHeight * length) / Math.abs(dy) : Infinity, length);
    ends[4 * edge + 2] = length < 1e-9 ? tx : tx - (dx / length) * reach;
    ends[4 * edge + 3] = length < 1e-9 ? ty : ty - (dy / length) * reach;
  };

  let work = 0;
  const crosses = (a: number, b: number): boolean => {
    const [ax, ay, bx, by] = [ends[4 * a], ends[4 * a + 1], ends[4 * a + 2], ends[4 * a + 3]];
    const [cx, cy, dx, dy] = [ends[4 * b], ends[4 * b + 1], ends[4 * b + 2], ends[4 * b + 3]];
    const side = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
    return side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0 && side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0;
  };
  const overCard = (edge: number, card: number): boolean => {
    const { s, t } = edges[edge];
    if (card === s || card === t || cards[card].disc < 0) return false;
    return crossesBox(ends[4 * edge], ends[4 * edge + 1], ends[4 * edge + 2], ends[4 * edge + 3], { x: x(card), y: y(card), halfWidth: cards[card].halfWidth, halfHeight: cards[card].halfHeight }, margin);
  };
  /**
   * What a link costs by itself: its length, and leaving its card back over it. A link to a table laid out apart has
   * no length to speak of: it only has to leave the way clear (see `overCard`), or every round of untangling would
   * draw its card a little further towards that side, and the layout would stretch from one opening to the next.
   */
  const ownCost = (edge: number): number => {
    const { s, t, weight, far } = edges[edge];
    if (far) return 0;
    const length = Math.hypot(ends[4 * edge + 2] - ends[4 * edge], ends[4 * edge + 3] - ends[4 * edge + 1]) / lengthUnit;
    const backwards = Math.abs(x(t) - x(s)) < cards[s].halfWidth + cards[t].halfWidth * 0.5 ? BACKWARDS : 0;
    return weight * (length + backwards);
  };

  /** What the links cost that the circles of `moved` change: those of their cards, and those crossing their cards. */
  const localCost = (moved: readonly number[]): number => {
    const touched = new Set<number>();
    for (const disc of moved) for (const edge of edgesOf[disc]) touched.add(edge);
    for (const edge of touched) place(edge);
    const movedCards = moved.flatMap((disc) => cardsOf[disc]);
    let cost = 0;
    for (const edge of touched) {
      cost += ownCost(edge);
      for (let card = 0; card < cards.length; card++) if (overCard(edge, card)) cost += OVER_CARD;
      for (let other = 0; other < edges.length; other++) {
        if (other === edge || (touched.has(other) && other < edge)) continue;
        const [a, b] = [edges[edge], edges[other]];
        if (a.s === b.s || a.s === b.t || a.t === b.s || a.t === b.t) continue;
        if (!touched.has(other)) place(other);
        if (crosses(edge, other)) cost += CROSSING;
      }
    }
    for (let edge = 0; edge < edges.length; edge++) {
      if (touched.has(edge)) continue;
      place(edge);
      for (const card of movedCards) if (overCard(edge, card)) cost += OVER_CARD;
    }
    work += touched.size * (cards.length + edges.length) + edges.length * movedCards.length;
    return cost;
  };

  const clearOf = (disc: number, others: ReadonlySet<number> = new Set()): boolean =>
    (work += discs.length) > 0 &&
    discs.every((other, at) => at === disc || others.has(at) || Math.hypot(other.x - discs[disc].x, other.y - discs[disc].y) >= other.radius + discs[disc].radius + gap - 1e-6);

  /** Turns the cards of a circle by `angle` and mirrors them top to bottom when asked. */
  const transform = (disc: number, angle: number, mirror: boolean): void => {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    for (const card of cardsOf[disc]) {
      const oy = mirror ? -cards[card].oy : cards[card].oy;
      [cards[card].ox, cards[card].oy] = [cards[card].ox * cos - oy * sin, cards[card].ox * sin + oy * cos];
    }
  };

  const linked = discs.map(() => new Set<number>());
  for (const { s, t } of edges) {
    const [a, b] = [cards[s].disc, cards[t].disc];
    if (a === b || a < 0 || b < 0) continue;
    linked[a].add(b);
    linked[b].add(a);
  }

  improve();
  // the cards keep where they were turned to
  for (const card of cards) if (card.disc >= 0) discs[card.disc].offsets.set(card.id, { x: card.ox, y: card.oy, z: 0 });

  function improve(): void {
    const order = discs.map((_, at) => at).filter((at) => edgesOf[at].length > 0).sort((a, b) => edgesOf[b].length - edgesOf[a].length);
    for (let round = 0; round < ROUNDS; round++) {
      let improved = false;
      for (const disc of order) {
        if (work > BUDGET) return;
        const here = discs[disc];
        const before = localCost([disc]);

        // its cards turned or mirrored where it stands
        const turns = cardsOf[disc].length < 2 ? 0 : Math.max(1, freedom.turns);
        let best = { cost: before, apply: () => {} };
        const saved = cardsOf[disc].map((card) => [cards[card].ox, cards[card].oy] as const);
        const restore = () => cardsOf[disc].forEach((card, at) => ([cards[card].ox, cards[card].oy] = saved[at]));
        for (let turn = 0; turn < turns; turn++)
          for (const mirror of [false, true]) {
            if (turn === 0 && !mirror) continue;
            const angle = (2 * Math.PI * turn) / turns;
            transform(disc, angle, mirror);
            const cost = localCost([disc]);
            if (cost < best.cost - 1e-6) best = { cost, apply: () => transform(disc, angle, mirror) };
            restore();
          }

        // moved: against the circles it is linked to or those nearest them, or a step aside
        const [x0, y0] = [here.x, here.y];
        const spots: [number, number][] = [];
        const near = new Set(linked[disc]);
        for (const other of linked[disc])
          discs
            .map((_, at) => at)
            .filter((at) => at !== disc)
            .sort((a, b) => Math.hypot(discs[a].x - discs[other].x, discs[a].y - discs[other].y) - discs[a].radius - (Math.hypot(discs[b].x - discs[other].x, discs[b].y - discs[other].y) - discs[b].radius))
            .slice(0, NEAREST)
            .forEach((at) => near.add(at));
        near.delete(disc);
        for (const other of near) {
          const reach = discs[other].radius + here.radius + gap * 1.0001;
          for (let step = 0; step < TANGENT_STEPS; step++) {
            const angle = (2 * Math.PI * step) / TANGENT_STEPS;
            spots.push([discs[other].x + reach * Math.cos(angle), discs[other].y + reach * Math.sin(angle)]);
          }
        }
        for (let step = 0; step < 8; step++) {
          const angle = (2 * Math.PI * step) / 8;
          spots.push([x0 + here.radius * Math.cos(angle), y0 + here.radius * Math.sin(angle)]);
        }
        for (const [sx, sy] of spots) {
          [here.x, here.y] = [sx, sy];
          if (!clearOf(disc)) continue;
          const cost = localCost([disc]);
          if (cost < best.cost - 1e-6) best = { cost, apply: () => ([here.x, here.y] = [sx, sy]) };
        }
        [here.x, here.y] = [x0, y0];

        // in the place of a circle near, that one in its place
        for (const other of near) {
          const there = discs[other];
          const pair = [disc, other];
          const swap = () => ([here.x, here.y, there.x, there.y] = [there.x, there.y, here.x, here.y]);
          swap();
          const fits = clearOf(disc, new Set([other])) && clearOf(other, new Set([disc])) && Math.hypot(here.x - there.x, here.y - there.y) >= here.radius + there.radius + gap - 1e-6;
          swap();
          if (!fits) continue;
          const was = localCost(pair);
          swap();
          const gain = was - localCost(pair);
          swap();
          if (before - gain < best.cost - 1e-6) best = { cost: before - gain, apply: swap };
        }

        if (best.cost < before - 1e-6) {
          best.apply();
          improved = true;
        }
      }
      if (!improved) return;
    }
  }
}

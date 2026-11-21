import type { Point } from '../cluster/cluster-bounds';
import { type Ball, enclosingBall } from '../cluster/enclosing-sphere';
import { crossesBox } from '../cluster/segment-box';
import type { CodeGraph, CodeNode } from '../graph/code-graph';
import { VAULT_ATTRIBUTE } from '../graph/vault';
import { CLUSTER_BAND, CLUSTER_BOX_MARGIN, cardSize, placeTables, separateClusterBoxes } from './place-tables';
import type { Placement, PlacementOptions } from './placement';
import { seedDiscs } from './seed-discs';
import { type Disc, type DiscFreedom, type UntangledLink, untangle } from './untangle';

/** Room between two cards of a cluster, in node radii (times the node spacing). */
const CARD_GAP = 1.5;
/** Rounds spent drawing the linked clusters together once they are all set down without touching. */
const RELAX_ROUNDS = 120;
/** Beyond this many circles the rounds would cost too much: the first setting down, already clear, stays. */
const RELAX_LIMIT = 600;
/** Directions tried around each circle already set down, for the next one to touch it. */
const TANGENT_STEPS = 24;
/** Circles already set down, nearest the spot wanted, the next one is tried against. */
const NEAREST = 12;
/** The angles the cards of a circle are tried turned by, when nothing keeps them from turning. */
const FREE_TURNS = 12;
/** Turns the rectangles and the circles of the clusters take at moving the clusters apart, at most. */
const BOX_ROUNDS = 6;
/** Quarter turns, which put the cards of a grid back on its lines: the circles of a Data Vault on a grid turn no other way. */
const QUARTER_TURNS = 4;

/** How far a card reaches from its middle, whatever way it is turned: the circle around it. */
export const cardReachIn = (node: CodeNode, unit: number): number => {
  const { width, height } = cardSize(node, unit);
  return Math.hypot(width, height) / 2;
};


/**
 * The cards of a cluster around the one it is made of (its hub or its link), in rings: each card takes a slot as wide as
 * the widest one, so none touches another; the rings are as many as needed.
 */
export function ringAround(anchor: CodeNode | undefined, satellites: readonly CodeNode[], unit: number, gap: number): Map<string, Point> {
  const places = new Map<string, Point>();
  const centre = anchor ? cardReachIn(anchor, unit) : 0;
  if (anchor) places.set(anchor.id, { x: 0, y: 0, z: 0 });
  if (satellites.length === 0) return places;
  const widest = Math.max(...satellites.map((node) => cardReachIn(node, unit)));
  const slot = 2 * widest + gap;
  if (!anchor && satellites.length === 1) {
    places.set(satellites[0].id, { x: 0, y: 0, z: 0 });
    return places;
  }
  let radius = anchor ? centre + gap + widest : slot / 2;
  let ring = 0;
  for (let start = 0; start < satellites.length; ring++) {
    // a ring holds as many cards as keep a slot from one another (the chord between two neighbours), the rings a slot apart
    const room = Math.max(2, Math.floor(Math.PI / Math.asin(Math.min(1, slot / (2 * radius)))));
    const held = satellites.slice(start, start + room);
    const step = (2 * Math.PI) / held.length;
    held.forEach((node, index) => {
      // from the top, every other ring half a slot round, so that its cards stand between those of the ring inside
      const angle = Math.PI / 2 + (index + (ring % 2) / 2) * step;
      places.set(node.id, { x: radius * Math.cos(angle), y: radius * Math.sin(angle), z: 0 });
    });
    start += held.length;
    radius += slot;
  }
  return places;
}

/** The cards of a Data Vault cluster around its hub or link, in rings. */
const vaultRings = (nodes: readonly CodeNode[], unit: number, gap: number): Map<string, Point> => {
  const anchor = nodes.find((node) => node.attrs?.[VAULT_ATTRIBUTE] === 'hub' || node.attrs?.[VAULT_ATTRIBUTE] === 'link');
  const around = nodes.filter((node) => node !== anchor).sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id));
  return ringAround(anchor, around, unit, gap);
};

/** The circle of a cluster: its cards where `places` puts them, the circle the smallest holding them all. */
function discOf(id: string, nodes: readonly CodeNode[], unit: number, places: ReadonlyMap<string, Point>): Disc {
  const reachOf = new Map(nodes.map((node) => [node.id, cardReachIn(node, unit)] as const));
  // the ball the viewer draws around the cluster is this one: the circles are kept apart as they will be seen
  const ball: Ball = enclosingBall([...places].map(([member, center]) => ({ center, radius: reachOf.get(member)! })));
  const offsets = new Map([...places].map(([member, at]) => [member, { x: at.x - ball.center.x, y: at.y - ball.center.y, z: 0 }] as const));
  return { id, radius: ball.radius, offsets, x: 0, y: 0 };
}

const overlap = (a: Disc, b: Disc, gap: number): number => a.radius + b.radius + gap - Math.hypot(a.x - b.x, a.y - b.y);

/** A place on a grid, and the room a card takes around its middle. */
interface GridPlace {
  x: number;
  y: number;
  halfWidth: number;
  halfHeight: number;
}

/** The grid line nearest `value`. */
const lattice = (value: number, cell: number): number => Math.round(value / cell) * cell;

/** True when two cards, where they stand, do not overlap. */
const apart = (a: GridPlace, b: GridPlace): boolean =>
  Math.abs(a.x - b.x) >= a.halfWidth + b.halfWidth - 1e-6 || Math.abs(a.y - b.y) >= a.halfHeight + b.halfHeight - 1e-6;

/**
 * The place on the grid nearest `wanted` that `clear` takes, the lines of the grid around it tried ring by ring; the
 * place wanted itself when it is taken, and when no place near is.
 */
function freePlace(wanted: { x: number; y: number }, cell: number, clear: (x: number, y: number) => boolean, rings = 64): { x: number; y: number } {
  const start = { x: lattice(wanted.x, cell), y: lattice(wanted.y, cell) };
  if (clear(start.x, start.y)) return start;
  for (let ring = 1; ring <= rings; ring++) {
    const places: { x: number; y: number }[] = [];
    for (let i = -ring; i <= ring; i++)
      for (let j = -ring; j <= ring; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
        places.push({ x: start.x + i * cell, y: start.y + j * cell });
      }
    places.sort((a, b) => Math.hypot(a.x - start.x, a.y - start.y) - Math.hypot(b.x - start.x, b.y - start.y) || a.x - b.x || a.y - b.y);
    const found = places.find((place) => clear(place.x, place.y));
    if (found) return found;
  }
  return start;
}

/** How much a cluster may be spread to give each of its cards a place of its own on the grid, and by what steps. */
const MAX_SPREAD = 4;
const SPREAD_STEP = 0.05;

/**
 * The places on the grid of the cards of a cluster, the cluster spread from its middle by the least factor (at most
 * `MAX_SPREAD`) for every card to stand on a line of the grid of its own, `gap` clear of the others: the places in
 * between stay empty. Null when no such factor is found. The places come in the order of the cards.
 */
export function spreadOnGrid(cards: readonly GridPlace[], cell: number, gap: number): { x: number; y: number }[] | null {
  for (let factor = 1; factor <= MAX_SPREAD + 1e-9; factor += SPREAD_STEP) {
    const placed = cards.map((card) => ({ ...card, x: lattice(card.x * factor, cell), y: lattice(card.y * factor, cell) }));
    const clear = placed.every((a, i) => placed.every((b, j) => i >= j || apartBy(a, b, gap)));
    if (clear) return placed.map(({ x, y }) => ({ x, y }));
  }
  return null;
}

/** True when two cards, where they stand, keep `gap` between them along one of the axes. */
const apartBy = (a: GridPlace, b: GridPlace, gap: number): boolean =>
  Math.abs(a.x - b.x) >= a.halfWidth + b.halfWidth + gap - 1e-6 || Math.abs(a.y - b.y) >= a.halfHeight + b.halfHeight + gap - 1e-6;

/**
 * The step of the grid the cards of a Data Vault are put on, in scene units: the one asked for, and at least as wide as
 * the biggest card, so that two cards on neighbouring lines never overlap. 0 when no grid is asked for.
 */
export function vaultGrid(nodes: readonly CodeNode[], unit: number, grid: number): number {
  if (!(grid > 0)) return 0;
  let widest = 0;
  for (const node of nodes) {
    const { width, height } = cardSize(node, unit);
    widest = Math.max(widest, width, height);
  }
  return Math.max(grid, widest);
}

/**
 * Puts the cards of each circle on the grid, and the circles themselves: the card nearest the middle (the hub or the
 * link of a cluster) keeps it and the others take the free place nearest where they stood; the circles, grown to hold
 * their cards, are then set down on the grid, the biggest first, each where it stands when it keeps its room. So the
 * cards of a layer line up in columns and rows, and the clusters too, none touching.
 */
export function gridDiscs(discs: Disc[], gap: number, cell: number, sizeOf: (id: string) => { width: number; height: number }): void {
  if (!(cell > 0)) return;
  for (const disc of discs) {
    const cards = [...disc.offsets].map(([id, at]) => {
      const { width, height } = sizeOf(id);
      return { id, x: at.x, y: at.y, halfWidth: width / 2, halfHeight: height / 2 };
    });
    // the cluster is spread as much as it takes for each card to have a place of its own, rather than the cards
    // being pushed to the nearest free place: the places left empty keep the shape of the ring, and its links straight
    const spread = spreadOnGrid(cards, cell, gap);
    if (spread) cards.forEach((card, index) => ([card.x, card.y] = [spread[index].x, spread[index].y]));
    else {
      for (const card of cards) [card.x, card.y] = [lattice(card.x, cell), lattice(card.y, cell)];
      // the card nearest the middle keeps it; the others go to the free place nearest theirs
      cards.sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y) || b.halfWidth + b.halfHeight - (a.halfWidth + a.halfHeight) || a.id.localeCompare(b.id));
      const placed: GridPlace[] = [];
      for (const card of cards) {
        const place = freePlace(card, cell, (x, y) => placed.every((other) => apart({ ...card, x, y }, other)));
        card.x = place.x;
        card.y = place.y;
        placed.push(card);
      }
    }
    disc.offsets = new Map(cards.map((card) => [card.id, { x: card.x, y: card.y, z: 0 }] as const));
    // the circle grows to hold its cards where the grid put them
    disc.radius = Math.max(0, ...cards.map((card) => Math.hypot(card.x, card.y) + Math.hypot(card.halfWidth, card.halfHeight)));
  }
  const settled: Disc[] = [];
  for (const disc of [...discs].sort((a, b) => b.radius - a.radius || a.id.localeCompare(b.id))) {
    const place = freePlace(disc, cell, (x, y) => settled.every((other) => Math.hypot(other.x - x, other.y - y) >= other.radius + disc.radius + gap - 1e-6));
    disc.x = place.x;
    disc.y = place.y;
    settled.push(disc);
  }
}

/** What a link crossing another costs, against a link as long as a card is wide, and what a link running over a card. */
const CROSSING = 3;
const OVER_CARD = 8;
/** Room kept around a link running over a card, so that running along its border counts. */
const LINK_MARGIN = 0.05;
/** Pairs of links, and links over cards, checked over all the rings before the cards stay where they are. */
const ORDER_WORK = 4e7;

/** A card of a ring: where it stands from the middle of its cluster, and how far it reaches. */
interface RingCard {
  id: string;
  /** The disc it is in; -1 for the far end of a link to a table laid out apart. */
  disc: number;
  ox: number;
  oy: number;
  halfWidth: number;
  halfHeight: number;
  reach: number;
}

/** A link between two cards, or to a table laid out apart, its far end well aside. */
interface RingWire {
  s: number;
  t: number;
  weight: number;
}

/**
 * Puts the cards of each ring in the places that face where their links lead: the card nearest the middle (the hub or
 * the link of a cluster) keeps it, the others take one another's places, the arrangement whose links cross the fewest
 * and run over the fewest cards being kept. A place is only taken when no two cards of the ring touch, and when the
 * circle grown to hold them keeps its room from every other circle: a cluster stays whole, its cards inside it and its
 * circle apart from those next to it. Nothing moves between the circles, nor across a layer.
 */
export function orderRings(discs: Disc[], links: readonly UntangledLink[], sizeOf: (id: string) => { width: number; height: number }, gap: number): boolean {
  if (discs.length === 0) return false;
  const cards: RingCard[] = [];
  const index = new Map<string, number>();
  discs.forEach((disc, at) => {
    for (const [id, offset] of disc.offsets) {
      const { width, height } = sizeOf(id);
      index.set(id, cards.length);
      cards.push({ id, disc: at, ox: offset.x, oy: offset.y, halfWidth: width / 2, halfHeight: height / 2, reach: Math.hypot(width, height) / 2 });
    }
  });
  // the far end of a link to a table laid out apart: a point well beyond the circles, on the side it leads to and at the
  // height of the card it leaves (where the link runs out), so that a ring standing in its way is seen to be in it
  const far = 20 * Math.max(1, ...discs.map((disc) => Math.hypot(disc.x, disc.y) + disc.radius));
  const farEnd = (known: number, sign: number): number => {
    const card = cards[known];
    const y = card.disc < 0 ? card.oy : discs[card.disc].y + card.oy;
    const id = `\u0000beyond:${known}`;
    index.set(id, cards.length);
    cards.push({ id, disc: -1, ox: Math.sign(sign) * far, oy: y, halfWidth: 0, halfHeight: 0, reach: 0 });
    return cards.length - 1;
  };
  const wires: RingWire[] = [];
  for (const link of links) {
    const away = link.away ?? 0;
    const weight = link.weight ?? 1;
    const s = index.get(link.source);
    const t = index.get(link.target);
    if (s !== undefined && t !== undefined) {
      if (s !== t) wires.push({ s, t, weight });
    } else if (s !== undefined && away) wires.push({ s, t: farEnd(s, away), weight });
    else if (t !== undefined && away) wires.push({ s: farEnd(t, away), t, weight });
  }
  if (wires.length === 0) return false;

  const widths = cards.filter((card) => card.halfWidth > 0).map((card) => 2 * card.halfWidth).sort((a, b) => a - b);
  const unit = widths.length > 0 ? Math.max(1e-9, widths[Math.floor(widths.length / 2)]) : 1;
  const margin = LINK_MARGIN * unit;
  const touching = cards.map(() => [] as number[]);
  wires.forEach((wire, at) => {
    touching[wire.s].push(at);
    if (wire.t !== wire.s) touching[wire.t].push(at);
  });
  /** Where a card stands in the scene: from the middle of its circle, or where the far end of a link was put. */
  const place = (card: RingCard): Point => (card.disc < 0 ? { x: card.ox, y: card.oy, z: 0 } : { x: discs[card.disc].x + card.ox, y: discs[card.disc].y + card.oy, z: 0 });
  const side = (a: Point, b: Point, c: Point): number => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  const crosses = (a: RingWire, b: RingWire): boolean => {
    const [a0, a1, b0, b1] = [place(cards[a.s]), place(cards[a.t]), place(cards[b.s]), place(cards[b.t])];
    return side(a0, a1, b0) * side(a0, a1, b1) < 0 && side(b0, b1, a0) * side(b0, b1, a1) < 0;
  };

  let work = ORDER_WORK;
  /** What the links of a ring cost, and those that cross them or run over its cards: length, crossings and cards run over. */
  const cost = (ring: ReadonlySet<number>, touched: readonly number[]): number => {
    let total = 0;
    const seen = new Set(touched);
    for (const at of touched) {
      const wire = wires[at];
      const [from, to] = [place(cards[wire.s]), place(cards[wire.t])];
      total += (wire.weight * Math.hypot(to.x - from.x, to.y - from.y)) / unit;
      for (let other = 0; other < wires.length; other++) {
        if (other === at || (seen.has(other) && other < at)) continue;
        if (--work < 0) return total;
        if (crosses(wire, wires[other])) total += wire.weight * CROSSING;
      }
      for (let card = 0; card < cards.length; card++) {
        if (card === wire.s || card === wire.t) continue;
        const one = cards[card];
        const at2 = place(one);
        if (--work < 0) return total;
        if (crossesBox(from.x, from.y, to.x, to.y, { x: at2.x, y: at2.y, halfWidth: one.halfWidth, halfHeight: one.halfHeight }, margin)) total += wire.weight * OVER_CARD;
      }
    }
    // a link that runs over nothing of the ring itself may still run over the cards that moved
    for (let at = 0; at < wires.length; at++) {
      if (seen.has(at)) continue;
      const wire = wires[at];
      const [from, to] = [place(cards[wire.s]), place(cards[wire.t])];
      for (const card of ring) {
        const one = cards[card];
        const at2 = place(one);
        if (--work < 0) return total;
        if (crossesBox(from.x, from.y, to.x, to.y, { x: at2.x, y: at2.y, halfWidth: one.halfWidth, halfHeight: one.halfHeight }, margin)) total += wire.weight * OVER_CARD;
      }
    }
    return total;
  };

  let changed = false;
  for (let at = 0; at < discs.length && work > 0; at++) {
    const members = cards.map((_, card) => card).filter((card) => cards[card].disc === at);
    if (members.length < 3) continue;
    members.sort((a, b) => Math.hypot(cards[a].ox, cards[a].oy) - Math.hypot(cards[b].ox, cards[b].oy) || cards[a].id.localeCompare(cards[b].id));
    // the card nearest the middle is the hub or the link of the cluster: its ring turns around it
    const movable = members.slice(1);
    const ring = new Set(members);
    const touched: number[] = [];
    wires.forEach((wire, wireAt) => {
      if (ring.has(wire.s) || ring.has(wire.t)) touched.push(wireAt);
    });
    if (touched.length === 0) continue;

    // where each card would stand to face the cards it leads to, away from those of its own ring
    const centre = { x: discs[at].x, y: discs[at].y, z: 0 };
    const aimed = movable.map((card) => {
      let [sumX, sumY, weight] = [0, 0, 0];
      for (const wireAt of touching[card]) {
        const wire = wires[wireAt];
        const other = wire.s === card ? wire.t : wire.s;
        if (cards[other].disc === at) continue;
        const far2 = place(cards[other]);
        sumX += (far2.x - centre.x) * wire.weight;
        sumY += (far2.y - centre.y) * wire.weight;
        weight += wire.weight;
      }
      return weight > 0 ? Math.atan2(sumY, sumX) : Math.atan2(cards[card].oy, cards[card].ox);
    });
    const spots = movable.map((card) => ({ x: cards[card].ox, y: cards[card].oy }));
    const spotAngles = spots.map((spot) => Math.atan2(spot.y, spot.x));
    // the cards and the places in the same order round the middle: a turn of one against the others, either way
    const cardOrder = movable.map((_, slot) => slot).sort((a, b) => aimed[a] - aimed[b] || cards[movable[a]].id.localeCompare(cards[movable[b]].id));
    const spotOrder = spots.map((_, spot) => spot).sort((a, b) => spotAngles[a] - spotAngles[b] || a - b);

    const saved = movable.map((card) => ({ x: cards[card].ox, y: cards[card].oy }));
    /** The radius of the circle holding the ring where its cards now stand, or null when two cards touch or another circle is in the way. */
    const fits = (): number | null => {
      for (let i = 0; i < members.length; i++)
        for (let j = i + 1; j < members.length; j++) {
          const [a, b] = [cards[members[i]], cards[members[j]]];
          if (Math.abs(a.ox - b.ox) < a.halfWidth + b.halfWidth - 1e-6 && Math.abs(a.oy - b.oy) < a.halfHeight + b.halfHeight - 1e-6) return null;
        }
      const radius = Math.max(0, ...members.map((card) => Math.hypot(cards[card].ox, cards[card].oy) + cards[card].reach));
      for (let other = 0; other < discs.length; other++) {
        if (other === at) continue;
        if (Math.hypot(discs[other].x - centre.x, discs[other].y - centre.y) < radius + discs[other].radius + gap - 1e-6) return null;
      }
      return radius;
    };

    let best = { total: cost(ring, touched), radius: 0, pick: null as number[] | null };
    const consider = (pick: readonly number[]): void => {
      if (work < 0) return;
      movable.forEach((card, slot) => {
        cards[card].ox = spots[pick[slot]].x;
        cards[card].oy = spots[pick[slot]].y;
      });
      const radius = fits();
      if (radius !== null) {
        const total = cost(ring, touched);
        if (total < best.total - 1e-6) best = { total, radius, pick: [...pick] };
      }
      movable.forEach((card, slot) => {
        cards[card].ox = saved[slot].x;
        cards[card].oy = saved[slot].y;
      });
    };

    for (const direction of [1, -1] as const)
      for (let shift = 0; shift < movable.length; shift++) {
        const pick = new Array<number>(movable.length);
        cardOrder.forEach((slot, order) => {
          pick[slot] = spotOrder[((direction * order + shift) % movable.length + movable.length) % movable.length];
        });
        consider(pick);
      }
    if (best.pick) {
      movable.forEach((card, slot) => {
        const spot = spots[best.pick![slot]];
        discs[at].offsets.set(cards[card].id, { x: spot.x, y: spot.y, z: 0 });
      });
      discs[at].radius = best.radius;
      changed = true;
    }
  }
  return changed;
}

/** True when the circle, where it is, keeps its room from every circle set down. */
const clear = (disc: Disc, placed: readonly Disc[], gap: number): boolean => placed.every((other) => overlap(disc, other, gap) <= 1e-6);

/**
 * Sets the circles down one by one, each next to those it is linked to the most: where it is wanted when it is free,
 * else touching one of the circles nearest that spot, at the place of them nearest it. No two circles overlap.
 */
function setDown(discs: Disc[], weights: ReadonlyMap<string, ReadonlyMap<string, number>>, gap: number): void {
  const byId = new Map(discs.map((disc) => [disc.id, disc] as const));
  const degree = (disc: Disc) => [...(weights.get(disc.id)?.values() ?? [])].reduce((sum, weight) => sum + weight, 0);
  const pending = new Set(discs.map((disc) => disc.id));
  const placed: Disc[] = [];
  const pull = new Map<string, number>();
  const rank = (a: Disc, b: Disc) => (pull.get(b.id) ?? 0) - (pull.get(a.id) ?? 0) || degree(b) - degree(a) || b.radius - a.radius || a.id.localeCompare(b.id);

  while (pending.size > 0) {
    const disc = [...pending].map((id) => byId.get(id)!).sort(rank)[0];
    pending.delete(disc.id);
    const neighbours = [...(weights.get(disc.id) ?? [])].map(([id, weight]) => ({ other: byId.get(id)!, weight })).filter(({ other }) => !pending.has(other.id) && other !== disc);
    const total = neighbours.reduce((sum, { weight }) => sum + weight, 0);
    // towards its neighbours set down; the one with none on the rim of what is there, nearest the middle
    const target =
      total > 0
        ? { x: neighbours.reduce((sum, { other, weight }) => sum + other.x * weight, 0) / total, y: neighbours.reduce((sum, { other, weight }) => sum + other.y * weight, 0) / total }
        : { x: 0, y: 0 };
    [disc.x, disc.y] = [target.x, target.y];
    if (!clear(disc, placed, gap)) {
      const near = [...placed].sort((a, b) => Math.hypot(a.x - target.x, a.y - target.y) - a.radius - (Math.hypot(b.x - target.x, b.y - target.y) - b.radius)).slice(0, NEAREST);
      let best: { x: number; y: number; distance: number } | null = null;
      for (const other of near) {
        const reach = other.radius + disc.radius + gap * 1.0001;
        for (let step = 0; step < TANGENT_STEPS; step++) {
          const angle = (2 * Math.PI * step) / TANGENT_STEPS;
          [disc.x, disc.y] = [other.x + reach * Math.cos(angle), other.y + reach * Math.sin(angle)];
          const distance = Math.hypot(disc.x - target.x, disc.y - target.y);
          if ((best === null || distance < best.distance) && clear(disc, placed, gap)) best = { x: disc.x, y: disc.y, distance };
        }
      }
      // all round the nearest ones taken: further out, on a spiral, until there is room
      for (let turn = 1; best === null; turn++) {
        const angle = turn * 2.399963;
        const distance = Math.sqrt(turn) * (disc.radius + gap);
        [disc.x, disc.y] = [target.x + distance * Math.cos(angle), target.y + distance * Math.sin(angle)];
        if (clear(disc, placed, gap)) best = { x: disc.x, y: disc.y, distance };
      }
      [disc.x, disc.y] = [best.x, best.y];
    }
    placed.push(disc);
    for (const [id, weight] of weights.get(disc.id) ?? []) if (pending.has(id)) pull.set(id, (pull.get(id) ?? 0) + weight);
  }
}

/** Pushes apart the circles that overlap, the smaller moving the more; true when none overlaps any more. */
function separate(discs: Disc[], gap: number, rounds: number): boolean {
  for (let round = 0; round < rounds; round++) {
    let moved = false;
    for (let i = 0; i < discs.length; i++)
      for (let j = i + 1; j < discs.length; j++) {
        const [a, b] = [discs[i], discs[j]];
        const depth = overlap(a, b, gap);
        if (depth <= 1e-6) continue;
        moved = true;
        let [dx, dy] = [b.x - a.x, b.y - a.y];
        let distance = Math.hypot(dx, dy);
        if (distance < 1e-9) [dx, dy, distance] = [Math.cos(i + j), Math.sin(i + j), 1];
        const share = (a.radius * a.radius) / (a.radius * a.radius + b.radius * b.radius || 1);
        const push = depth * 1.0001;
        a.x -= (dx / distance) * push * (1 - share);
        a.y -= (dy / distance) * push * (1 - share);
        b.x += (dx / distance) * push * share;
        b.y += (dy / distance) * push * share;
      }
    if (!moved) return true;
  }
  return false;
}

/** Draws the linked circles together and all of them a little towards the middle, then pushes the overlapping ones apart; kept only when none overlaps in the end. */
function relax(discs: Disc[], weights: ReadonlyMap<string, ReadonlyMap<string, number>>, gap: number): void {
  if (discs.length < 3 || discs.length > RELAX_LIMIT) return;
  const before = discs.map((disc) => ({ x: disc.x, y: disc.y }));
  const byId = new Map(discs.map((disc) => [disc.id, disc] as const));
  const strongest = Math.max(1, ...[...weights.values()].flatMap((row) => [...row.values()]));
  for (let round = 0; round < RELAX_ROUNDS; round++) {
    const heat = 1 - round / RELAX_ROUNDS;
    for (const disc of discs) {
      for (const [id, weight] of weights.get(disc.id) ?? []) {
        const other = byId.get(id)!;
        if (other.id < disc.id) continue;
        const distance = Math.hypot(other.x - disc.x, other.y - disc.y);
        const slack = distance - (disc.radius + other.radius + gap);
        if (slack <= 0 || distance < 1e-9) continue;
        const pull = 0.25 * heat * (0.5 + 0.5 * (weight / strongest)) * slack;
        const [ux, uy] = [(other.x - disc.x) / distance, (other.y - disc.y) / distance];
        const share = (disc.radius * disc.radius) / (disc.radius * disc.radius + other.radius * other.radius || 1);
        disc.x += ux * pull * (1 - share);
        disc.y += uy * pull * (1 - share);
        other.x -= ux * pull * share;
        other.y -= uy * pull * share;
      }
      disc.x *= 1 - 0.02 * heat;
      disc.y *= 1 - 0.02 * heat;
    }
    separate(discs, gap, 4);
  }
  if (!separate(discs, gap, 400)) discs.forEach((disc, index) => ([disc.x, disc.y] = [before[index].x, before[index].y]));
}

/**
 * Draws the linked circles nearer to one another, along the way their links lead: the move is kept only when the links
 * are really shorter and no circle overlaps another. This is the last word on where the clusters stand, after the turns
 * that cleared the crossings; their cards keep their places inside them.
 */
export function shortenLinks(discs: Disc[], weights: ReadonlyMap<string, ReadonlyMap<string, number>>, gap: number): void {
  if (discs.length < 2 || discs.length > RELAX_LIMIT) return;
  const before = discs.map((disc) => ({ x: disc.x, y: disc.y }));
  const cost = (): number => {
    let total = 0;
    for (const [id, row] of weights) {
      const from = discs.find((disc) => disc.id === id)!;
      for (const [other, weight] of row) {
        if (id >= other) continue;
        const to = discs.find((disc) => disc.id === other)!;
        total += weight * Math.max(0, Math.hypot(to.x - from.x, to.y - from.y) - from.radius - to.radius);
      }
    }
    return total;
  };
  const base = cost();
  const byId = new Map(discs.map((disc) => [disc.id, disc] as const));
  for (let round = 0; round < 40; round++) {
    const heat = 1 - round / 40;
    for (const disc of discs) {
      let [sumX, sumY, total] = [0, 0, 0];
      for (const [id, weight] of weights.get(disc.id) ?? []) {
        const other = byId.get(id)!;
        sumX += other.x * weight;
        sumY += other.y * weight;
        total += weight;
      }
      if (total === 0) continue;
      disc.x += ((sumX / total - disc.x) * 0.2 * heat);
      disc.y += ((sumY / total - disc.y) * 0.2 * heat);
    }
    separate(discs, gap, 4);
  }
  if (!separate(discs, gap, 400) || cost() >= base - 1e-6) discs.forEach((disc, index) => ([disc.x, disc.y] = [before[index].x, before[index].y]));
}

/**
 * The tables of a Data Vault in a plane: each hub and each link at the middle of the ring of its satellites, the circle
 * around them the cluster; the clusters, and the tables in none, are circles set down without overlapping, each near
 * those it is linked to (a link between the hubs it joins). `beyond` are the links to tables laid out apart (in the
 * box of another layer), on the side they stand: the cards leave them the way clear.
 */
export function placeVault(graph: CodeGraph, options: Pick<PlacementOptions, 'unit' | 'spacing' | 'gap' | 'groupAttribute' | 'seed' | 'grid'>, beyond: readonly UntangledLink[] = []): Placement {
  return placeInDiscs(graph, options, (nodes, _part, cardGap) => vaultRings(nodes, options.unit, cardGap), { turns: FREE_TURNS, order: true }, beyond, true);
}

/**
 * The tables of a data model in a plane, each group of tables in a circle of its own: inside it, laid out in layers by
 * `placeTables` (a table above those it refers to); the circles, which the viewer draws as the spheres of the clusters,
 * set down without overlapping, each near those it is linked to.
 */
export function placeTableClusters(graph: CodeGraph, options: Pick<PlacementOptions, 'unit' | 'spacing' | 'gap' | 'groupAttribute' | 'seed'>): Placement {
  return placeInDiscs(graph, options, (_nodes, part) => new Map(placeTables(part, options).positions), { turns: 0 });
}

/**
 * The cards of each cluster (and each card in none) placed by `arrange` around any middle, in the circle the smallest
 * holding them; the circles set down apart, without overlapping, each near those it is linked to the most, then moved,
 * mirrored or turned (as `freedom` lets them) for the links to cross the fewest cards (see `untangle`). On a grid, the
 * cards and the circles are put on its lines at the end, and the circles are only turned by quarters, which keeps them
 * there (see `gridDiscs`). A ring then has its satellites take the places that face where their links lead, the one at
 * the middle keeping it, its circle kept apart from the others (see `orderRings`).
 */
function placeInDiscs(
  graph: CodeGraph,
  options: Pick<PlacementOptions, 'unit' | 'spacing' | 'gap' | 'groupAttribute' | 'seed' | 'grid'>,
  arrange: (nodes: readonly CodeNode[], part: CodeGraph, cardGap: number) => ReadonlyMap<string, Point>,
  freedom: DiscFreedom,
  beyond: readonly UntangledLink[] = [],
  /** Whether each cluster is drawn with a band over its cards holding its title. */
  titled = false,
): Placement {
  const { unit } = options;
  const spacing = options.spacing ?? 1;
  const cardGap = CARD_GAP * spacing * unit;
  const gap = Math.max(options.gap, cardGap);
  const attribute = options.groupAttribute ?? 'cluster';
  const cell = vaultGrid(graph.nodes, unit, options.grid ?? 0);

  const members = new Map<string, CodeNode[]>();
  const discOfNode = new Map<string, string>();
  for (const node of graph.nodes) {
    const group = node.attrs?.[attribute];
    // a table in no cluster is a circle of its own
    const id = typeof group === 'string' ? `cluster:${group}` : `node:${node.id}`;
    members.set(id, [...(members.get(id) ?? []), node]);
    discOfNode.set(node.id, id);
  }
  const discs = [...members]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, nodes]) => {
      const ids = new Set(nodes.map((node) => node.id));
      const part: CodeGraph = { ...graph, nodes, edges: graph.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)) };
      return discOf(id, nodes, unit, arrange(nodes, part, cardGap));
    });

  const weights = new Map<string, Map<string, number>>();
  const add = (from: string, to: string, weight: number) => {
    const row = weights.get(from) ?? new Map<string, number>();
    row.set(to, (row.get(to) ?? 0) + weight);
    weights.set(from, row);
  };
  for (const edge of graph.edges) {
    const [from, to] = [discOfNode.get(edge.source), discOfNode.get(edge.target)];
    if (!from || !to || from === to) continue;
    add(from, to, edge.count ?? 1);
    add(to, from, edge.count ?? 1);
  }

  setDown(discs, weights, gap);
  relax(discs, weights, gap);
  // a placement seen before is taken back where it still holds: the untangling goes on from where it was left
  if (options.seed && seedDiscs(discs, options.seed) > 0) separate(discs, gap, 400);
  const nodes = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const links = graph.edges.filter((edge) => edge.source !== edge.target).map((edge) => ({ source: edge.source, target: edge.target, weight: edge.count ?? 1 }));
  untangle(discs, [...links, ...beyond], (id) => cardSize(nodes.get(id)!, unit), gap, {
    turns: cell > 0 ? Math.min(freedom.turns, QUARTER_TURNS) : freedom.turns,
  });
  // the crossings are clear: now bring the linked clusters as close as their circles allow; a layout seen before
  // already has that place, so a later opening keeps it instead of shortening it again and stretching the layers
  if (!options.seed) shortenLinks(discs, weights, gap);
  if (cell > 0) gridDiscs(discs, gap, cell, (id) => cardSize(nodes.get(id)!, unit));
  // the satellites of a ring then take the places that face where their links lead, the hub or link keeping its middle
  if (freedom.order) orderRings(discs, [...links, ...beyond], (id) => cardSize(nodes.get(id)!, unit), gap);

  const positions = new Map<string, Point>();
  const settle = (): void => {
    for (const disc of discs) for (const [id, at] of disc.offsets) positions.set(id, { x: disc.x + at.x, y: disc.y + at.y, z: 0 });
  };
  settle();
  // the clusters are drawn as the rectangles round their cards, which the circles around them do not keep apart at the
  // corners: the few whose rectangles (margin included) meet are pushed apart, those that do not are left where they are.
  // The circles are kept apart too, so that what moved for one does not undo the other: the two take turns, the
  // rectangles having the last word
  const boxGap = 2 * CLUSTER_BOX_MARGIN * unit;
  for (let round = 0; round < BOX_ROUNDS; round++) {
    const apart = separateClusterBoxes(graph.nodes, positions, unit, attribute, boxGap, titled ? CLUSTER_BAND * unit : 0);
    let moved = false;
    for (const disc of discs) {
      const [id] = [...disc.offsets.keys()];
      const [now, then] = [apart.get(id), positions.get(id)];
      if (!now || !then || (Math.abs(now.x - then.x) < 1e-9 && Math.abs(now.y - then.y) < 1e-9)) continue;
      moved = true;
      disc.x += now.x - then.x;
      disc.y += now.y - then.y;
    }
    if (!moved) break;
    if (round < BOX_ROUNDS - 1) separate(discs, gap, 400);
    settle();
  }
  return {
    kind: 'whole',
    systems: [],
    solarClusters: [],
    blocks: [],
    languageBoxes: [],
    positions,
    systemOf: () => undefined,
    blockOf: () => undefined,
    positionOf: (id) => positions.get(id),
  };
}

/**
 * The box holding the cards of a Data Vault laid out by `placeVault` and the spheres drawn around its clusters (the
 * smallest ball holding the circles of their cards, which may reach past the cards themselves).
 */
export function vaultExtent(nodes: readonly CodeNode[], positions: ReadonlyMap<string, Point>, unit: number, attribute: string | null): { min: Point; max: Point } {
  const min = { x: Infinity, y: Infinity, z: 0 };
  const max = { x: -Infinity, y: -Infinity, z: 0 };
  const include = (x: number, y: number, reach: number): void => {
    min.x = Math.min(min.x, x - reach);
    max.x = Math.max(max.x, x + reach);
    min.y = Math.min(min.y, y - reach);
    max.y = Math.max(max.y, y + reach);
  };
  const clusters = new Map<string, { center: Point; radius: number }[]>();
  const tops = new Map<string, number>();
  for (const node of nodes) {
    const at = positions.get(node.id);
    if (!at) continue;
    const reach = cardReachIn(node, unit);
    include(at.x, at.y, reach);
    const group = node.attrs?.[attribute ?? 'cluster'];
    if (typeof group === 'string') {
      clusters.set(group, [...(clusters.get(group) ?? []), { center: at, radius: reach }]);
      tops.set(group, Math.max(tops.get(group) ?? -Infinity, at.y + cardSize(node, unit).height / 2));
    }
  }
  for (const [group, circles] of clusters) {
    const ball = enclosingBall(circles);
    include(ball.center.x, ball.center.y, ball.radius);
    // the band holding the title stands over the cards of the cluster
    max.y = Math.max(max.y, (tops.get(group) ?? -Infinity) + (CLUSTER_BAND + CLUSTER_BOX_MARGIN) * unit);
  }
  return Number.isFinite(min.x) ? { min, max } : { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
}

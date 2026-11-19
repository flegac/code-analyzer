/** Reducing the links that cross when a graph is drawn in layers, such as the layers of a Data Vault. */

import type { GraphNode } from '../graph/graph-node';
import { type GraphLink, endpointId } from '../graph/graph.model';

/** A card that may be moved to reduce crossings: where it stands, its size, its layer and its cluster. */
export interface UncrossCard {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** The layer: a card only moves within the box of its layer, never across. */
  block: string;
  /** The cluster: the cards of one cluster move together, so the ring drawn around a hub or a link is kept. */
  group: string;
  /** A card held in place, and the cluster it is in, do not move. */
  pinned?: boolean;
}

/** A link between two cards, weighed by how many references it stands for. */
export interface UncrossLink {
  source: string;
  target: string;
  weight?: number;
}

/** The room a layer leaves its cards, frame and caption left out. */
export interface UncrossBox {
  top: number;
  bottom: number;
}

/** Cards beyond which the layers are left as they are: the sweep would cost more than it brings. */
const MAX_CARDS = 4000;
/** Room kept between two clusters that stand above one another. */
const GAP = 0.5;
/** Moves tried on the clusters of a layer that would overlap. */
const PUSH_ROUNDS = 24;
/** Sweeps over all layers, each going the other way. */
const PASSES = 4;
/** Link pairs checked over the whole sweep before the layers are left as they are. */
const MAX_PAIRS = 6_000_000;

interface Unit {
  /** Where the cards of the unit stand from its middle. */
  offsets: number[];
  members: UncrossCard[];
  y: number;
  desired: number;
  above: number;
  below: number;
  left: number;
  right: number;
  pinned: boolean;
}

interface Endpoint {
  source: UncrossCard;
  target: UncrossCard;
  weight: number;
}

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

const side = (a: UncrossCard, b: UncrossCard, card: UncrossCard): number =>
  Math.sign((b.x - a.x) * (card.y - a.y) - (b.y - a.y) * (card.x - a.x));

/** True when the two links cross, their ends all being different cards. */
const crosses = (a: Endpoint, b: Endpoint): boolean => {
  if (a.source === b.source || a.source === b.target || a.target === b.source || a.target === b.target) return false;
  return side(a.source, a.target, b.source) * side(a.source, a.target, b.target) < 0 && side(b.source, b.target, a.source) * side(b.source, b.target, a.target) < 0;
};

/**
 * Reduces the crossings of a graph drawn in layers by sorting, in each layer, the clusters by where the cards they
 * are linked to stand in the other layers: a barycentre sweep, as in the usual layered drawings. The cards of a
 * cluster keep their places around their hub or link, so the rings of a Data Vault are not broken. Nothing is
 * permuted and no order is searched: each layer is swept once per pass, its clusters moved by their barycentre, then
 * pushed apart where they would overlap. A move is kept only when it removes more crossings than it adds. On a grid
 * (`grid` wide, in scene units), a cluster only moves by whole steps of it, so that the cards it holds keep the lines
 * they stand on.
 */
export function uncross(cards: UncrossCard[], links: readonly UncrossLink[], boxes: ReadonlyMap<string, UncrossBox>, passes = PASSES, grid = 0): boolean {
  if (cards.length < 2 || cards.length > MAX_CARDS) return false;
  const byId = new Map(cards.map((card) => [card.id, card] as const));
  const wired: Endpoint[] = [];
  for (const link of links) {
    const [source, target] = [byId.get(link.source), byId.get(link.target)];
    if (source && target && source !== target) wired.push({ source, target, weight: link.weight ?? 1 });
  }
  // only the links that leave a layer can be drawn better by moving the layers against one another
  const between = wired.filter((endpoint) => endpoint.source.block !== endpoint.target.block);
  if (between.length === 0) return false;

  const blockCards = new Map<string, UncrossCard[]>();
  const blockUnits = new Map<string, Unit[]>();
  for (const card of cards) {
    blockCards.set(card.block, [...(blockCards.get(card.block) ?? []), card]);
    const units = blockUnits.get(card.block) ?? [];
    let unit = units.find((candidate) => candidate.members[0].group === card.group);
    if (!unit) {
      unit = { offsets: [], members: [], y: 0, desired: 0, above: 0, below: 0, left: Infinity, right: -Infinity, pinned: false };
      units.push(unit);
      blockUnits.set(card.block, units);
    }
    unit.members.push(card);
    unit.pinned ||= card.pinned === true;
  }

  // the links that touch each layer: only those can change when the layer moves
  const incident = new Map<string, Endpoint[]>();
  for (const endpoint of wired)
    for (const block of new Set([endpoint.source.block, endpoint.target.block])) incident.set(block, [...(incident.get(block) ?? []), endpoint]);
  const indexOf = new Map(wired.map((endpoint, at) => [endpoint, at] as const));

  let budget = MAX_PAIRS;
  /** The pairs of links that cross, one of them touching `layer`; each pair is counted once. */
  const crossings = (layer: readonly Endpoint[]): number => {
    const touched = new Set(layer.map((endpoint) => indexOf.get(endpoint)!));
    let count = 0;
    for (const endpoint of layer) {
      const at = indexOf.get(endpoint)!;
      for (let other = 0; other < wired.length; other++) {
        if (other === at || (touched.has(other) && other < at)) continue;
        if (--budget < 0) return count;
        if (crosses(endpoint, wired[other])) count++;
      }
    }
    return count;
  };

  /** Where the middle of a unit must stand for its links to reach the cards they lead to at their own height. */
  const aim = (unit: Unit): number => {
    const members = new Map(unit.members.map((card, at) => [card, unit.offsets[at]] as const));
    let sum = 0;
    let weight = 0;
    for (const endpoint of between) {
      const offset = members.get(endpoint.source) ?? (members.has(endpoint.target) ? members.get(endpoint.target) : undefined);
      if (offset === undefined) continue;
      const far = members.has(endpoint.source) ? endpoint.target : endpoint.source;
      sum += (far.y - offset) * endpoint.weight;
      weight += endpoint.weight;
    }
    return weight > 0 ? sum / weight : unit.y;
  };

  const measure = (unit: Unit): void => {
    let [sum, top, bottom, left, right] = [0, 0, 0, Infinity, -Infinity];
    for (const card of unit.members) sum += card.y;
    unit.y = sum / unit.members.length;
    unit.offsets = unit.members.map((card) => card.y - unit.y);
    unit.members.forEach((card, at) => {
      const offset = unit.offsets[at];
      top = Math.max(top, offset + card.height / 2);
      bottom = Math.max(bottom, -offset + card.height / 2);
      left = Math.min(left, card.x - card.width / 2);
      right = Math.max(right, card.x + card.width / 2);
    });
    [unit.above, unit.below, unit.left, unit.right] = [top, bottom, left, right];
  };

  /** Moves the units to where they are wanted, then pushes apart those that would overlap, keeping their order. */
  const spread = (units: Unit[], box: UncrossBox, cell: number): boolean => {
    if (!units.every((unit) => unit.above + unit.below <= box.top - box.bottom + 1e-6)) return false;
    // where each unit starts: on the grid, it only moves by whole steps from there, so its cards keep their lines
    const from = units.map((unit) => unit.y);
    const settle = (): void => {
      for (const unit of units) if (!unit.pinned) unit.y = clamp(unit.y, box.bottom + unit.below, box.top - unit.above);
    };
    for (const unit of units) if (!unit.pinned) unit.y = clamp(unit.desired, box.bottom + unit.below, box.top - unit.above);
    settle();
    for (let round = 0; round < PUSH_ROUNDS; round++) {
      let moved = false;
      for (let i = 0; i < units.length; i++)
        for (let j = i + 1; j < units.length; j++) {
          const [a, b] = [units[i], units[j]];
          if (a.right < b.left || b.right < a.left) continue;
          const [low, high] = a.y <= b.y ? [a, b] : [b, a];
          const room = low.above + high.below + GAP;
          const left = high.y - low.y;
          if (left >= room - 1e-6) continue;
          const movable = Number(!low.pinned) + Number(!high.pinned);
          if (movable === 0) return false;
          const push = (room - left) / movable;
          if (!low.pinned) low.y -= push;
          if (!high.pinned) high.y += push;
          moved = true;
        }
      settle();
      if (!moved) break;
    }
    // a cluster on the grid moves by whole steps, unless that would leave the room of the layer or touch the one next to it
    if (cell > 0) {
      units.forEach((unit, at) => {
        if (unit.pinned) return;
        const was = unit.y;
        const wanted = from[at] + Math.round((unit.y - from[at]) / cell) * cell;
        if (wanted < box.bottom + unit.below - 1e-6 || wanted > box.top - unit.above + 1e-6) return;
        unit.y = wanted;
        if (!clearOfUnit(unit, units)) unit.y = was;
      });
    }
    // clamped against the box, two units may still touch: leave the layer as it was
    for (let i = 0; i < units.length; i++)
      for (let j = i + 1; j < units.length; j++) {
        const [a, b] = [units[i], units[j]];
        if (a.right < b.left || b.right < a.left) continue;
        const [low, high] = a.y <= b.y ? [a, b] : [b, a];
        if (high.y - low.y < low.above + high.below + GAP - 1e-6) return false;
      }
    return true;
  };

  /** True when the unit keeps its room from every other unit of its layer. */
  const clearOfUnit = (unit: Unit, units: readonly Unit[]): boolean =>
    units.every((other) => {
      if (other === unit || other.right < unit.left || unit.right < other.left) return true;
      return Math.abs(other.y - unit.y) >= unit.above + other.below + GAP - 1e-6 || Math.abs(other.y - unit.y) >= unit.below + other.above + GAP - 1e-6;
    });

  const order = [...blockCards.keys()];
  let changed = false;
  for (let pass = 0; pass < passes && budget > 0; pass++) {
    let improved = false;
    for (const block of pass % 2 === 0 ? order : [...order].reverse()) {
      const units = blockUnits.get(block);
      const box = boxes.get(block);
      const layer = incident.get(block);
      if (!units || !box || !layer) continue;
      for (const unit of units) measure(unit);
      const aims = units.map(aim);
      if (aims.every((value, at) => Math.abs(value - units[at].y) < 1e-6)) continue;
      units.forEach((unit, at) => (unit.desired = aims[at]));
      const before = units.flatMap((unit) => unit.members.map((card) => card.y));
      const was = crossings(layer);
      if (budget < 0) break;
      if (!spread(units, box, grid)) continue;
      for (const unit of units) unit.members.forEach((card, at) => (card.y = unit.y + unit.offsets[at]));
      const now = crossings(layer);
      if (now < was) {
        changed = true;
        improved = true;
      } else {
        let at = 0;
        for (const unit of units) for (const card of unit.members) card.y = before[at++];
      }
    }
    if (!improved) break;
  }
  return changed;
}

/**
 * Reduces the crossings of the scene as it stands, each layer being swept within the room of its box. On a grid
 * (`grid` wide, in scene units), a cluster only moves by whole steps of it, as far as the room of its layer lets it,
 * so the cards it holds stay on their lines; the step is at least as wide as the biggest card, so two cards on
 * neighbouring lines never overlap.
 */
export function uncrossNodes(nodes: readonly GraphNode[], links: readonly GraphLink[], boxes: ReadonlyMap<string, UncrossBox>, grid = 0): boolean {
  const cards: UncrossCard[] = [];
  let widest = 0;
  for (const node of nodes) {
    const block = node.read<string>('block');
    if (typeof block !== 'string' || !Number.isFinite(node.x + node.y)) continue;
    const extent = node.meshes?.cardExtent?.() ?? { width: 0, height: 0 };
    widest = Math.max(widest, extent.width, extent.height);
    const group = node.read<string>('cluster') ?? node.id;
    cards.push({
      id: node.id,
      x: node.x,
      y: node.y,
      width: extent.width,
      height: extent.height,
      block,
      group,
      pinned: node.fx !== undefined || node.fy !== undefined || node.fz !== undefined,
    });
  }
  const wired = links.map((link) => ({ source: endpointId(link.source), target: endpointId(link.target), weight: link.count ?? 1 }));
  const cell = grid > 0 ? Math.max(grid, widest) : 0;
  if (!uncross(cards, wired, boxes, PASSES, cell)) return false;
  const byId = new Map(nodes.map((node) => [node.id, node] as const));
  for (const card of cards) {
    const node = byId.get(card.id)!;
    if (node.y === card.y) continue;
    node.y = card.y;
    node.vy = 0;
  }
  return true;
}

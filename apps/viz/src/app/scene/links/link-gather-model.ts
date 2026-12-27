import * as THREE from 'three';
import type { GraphNode } from '../../graph/model/graph-node';
import { crossesBox } from '../../layout/clusters/operations/segment-box';
import { type Area, type LayerBox, leavesArea } from './link-areas';
import { ORTHO_STUB } from './link-orthogonal';
import { type ScreenAxes } from './link-span';
import { type End, curve } from './link-turns';

/** The bundles of gathered links and the geometry their building, relaxation and drawing share. */

/**
 * Links that reach one table are drawn as a tree rather than a sheaf: wherever two of them come close enough on their
 * way to it, they meet at a junction and run on as one line. The tree is drawn once (see `GatheredWay`).
 *
 * Links from a box (a layer of a Data Vault, a schema of a data model) to a table in another box first meet at a
 * junction just out of their box, at its door (see `Gather`), whatever their distance: that junction stands for their
 * box in the tree of the table. The tree then comes into the box of the table by a door of that box.
 */
export interface Gather {
  /** The box the link leaves (with the table it reaches and the relation): the links of one key meet at its door. */
  key: string;
  /** The end all the links of the tree share: the table in the other box. */
  below: 'source' | 'target';
  /** Where the links of the key meet, just out of their box. */
  door: Door;
  /** Where the tree comes into the box of the table it reaches, if it does by a door. */
  entry?: Door;
}

/**
 * A door of a box, in the scene: a stretch of line just out of one of its sides, the way out of the box there, and how
 * far along the side a junction may slide on it.
 */
export interface Door {
  /** Where the line stands across the way out: y for a door at the top or bottom of a box, x for one at a side. */
  at: number;
  /** The way out of the box across that door (±1 on one axis). */
  sx: number;
  sy: number;
  /** The stretch of the line a junction may stand on: along x for a door at the top or bottom, along y at a side. */
  low: number;
  high: number;
}

/** A link that may be drawn in a tree with the others reaching the same table. */
export interface Gathering {
  source: GraphNode;
  target: GraphNode;
  /** Only links of the same relation share a way. */
  relation?: string;
  /** Whether the link is read from its target to its source (a Data Vault's arrows): only links read the same way share a way. */
  flip?: boolean;
  /** The rule of a Data Vault: the link leaves a layer for a table under it. */
  gather?: Gather;
  /** The box both ends of the link stand in (a layer, a schema): the link keeps in it. */
  box?: LayerBox;
  /** Whether the link meets the others reaching its target when they come close (see `gatherPaths`). */
  bundle?: boolean;
}

/**
 * How far the handles of a curved piece reach, as shares of the way between its ends, tried in turn: the shortest first,
 * so that a piece runs straight and turns tight at its ends (the junctions, the cards); a longer one only when the
 * straighter piece would cross a card. The shortest is at most `BEND` stubs long.
 */
const HANDLES = [0, 0.25, 0.5];

export const BEND = 3;

/** What a piece of a tree in one box costs when it leaves the box: more than the cards any piece would cross. */
const OUTSIDE = 1000;

/** No junction nearer the common end than this many stubs: the links would meet only to part at once. */
export const LEAST_TRUNK = 3;

/** How far towards the common end a junction stands at least, in stubs, past the ends it joins. */
export const LEAST_STEP = 2;

/** How near links must come to meet by default, in node radii. */
export const DEFAULT_BUNDLE = 8;

export interface Box {
  node: GraphNode;
  x: number;
  y: number;
  halfWidth: number;
  halfHeight: number;
  frame: boolean;
  /** How deep it stands across the screen, and how far it reaches that way (as far as along the screen: a sphere, a card facing the camera). */
  depth: number;
  deep: number;
}

/**
 * Whether `box` stands as deep as some of `tree` (its ends and its table), within `margin`: only then is it in the way
 * of its lines and junctions. In a graph laid out in space, the cards and the clusters the screen shows on the way of a
 * tree mostly stand in front of it, or behind; in a flat one, all stand at one depth, every one in the way.
 */
const inDepth = (box: Box, tree: Tree, margin: number): boolean => box.depth >= tree.depth.low - box.deep - margin && box.depth <= tree.depth.high + box.deep + margin;

export const point = new THREE.Vector3();

export const clamp = (value: number, low: number, high: number): number => (low > high ? (low + high) / 2 : Math.min(high, Math.max(low, value)));

export const distance = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);

/** A point of a tree: a link's own end (a leaf), a junction, a layer's junction, or the common end (the root). */
export interface Knot {
  id: string;
  x: number;
  y: number;
  /** The way a line runs on leaving the knot towards the common end; for the root, the way it runs into the card. */
  flow: { x: number; y: number };
  /** How the knot may move: not at all (an end), along its line under a layer (between `low` and `high`), or freely. */
  moves: 'pinned' | 'slides' | 'free';
  /** The axis a sliding knot moves along, between `low` and `high`. */
  axis?: 'x' | 'y';
  low?: number;
  high?: number;
  parent: Knot | null;
}

/** A link's own end in its tree. */
export interface Leaf {
  index: number;
  knot: Knot;
  /** Its junction under a layer, when it follows the rule of a Data Vault. */
  layer?: Knot;
}

export interface Tree {
  group: string;
  common: GraphNode;
  commonIsSource: boolean;
  root: Knot;
  leaves: Leaf[];
  layers: Map<string, Knot>;
  /** The junctions that move: those found by distance, and the layers' ones. */
  junctions: Set<Knot>;
  /** Where its cards stand on the screen: the table and the cards of its links. A frame holding one is no obstacle to it. */
  own: { x: number; y: number }[];
  /** The box all its links stand in, on the screen: its junctions and its lines keep in it. */
  area?: Area;
  /** How deep across the screen its ends and its table stand, the least and the most (see `inDepth`). */
  depth: { low: number; high: number };
  /** How it stood when last looked over for lines crossing and none was found (see `joinCrossings`): its shape, and where its knots stood. */
  uncrossed?: { shape: string; at: Map<Knot, { x: number; y: number }> };
}

/**
 * The trees of links being settled (see `bundleLinks`): their junctions move towards where the lines they join are the
 * shortest, the closest meet, as the temperature falls, until it is cold.
 */
export interface Bundles {
  trees: Tree[];
  links: readonly Gathering[];
  axes: ScreenAxes;
  unit: number;
  orthogonal: boolean;
  clearance: number;
  reach: number;
  /** The cards and frames the junctions keep out of, on the screen. */
  boxes: Box[];
  /**
   * The step under way, over the trees one after the other (see `relaxBundles`): the next tree, how the trees branched
   * before it, their lines then, how far the junctions moved so far; or the last look over the settled trees.
   */
  sweep?: { at: number; before: string; lines: Line[][]; moved: number; last: boolean };
  /** The cards of `boxes` by the cells of a grid they stand in (see `boxesNear`), made when first needed. */
  grid?: Map<string, Box[]>;
  /** The links in no tree, straight from end to end: the junctions keep clear of them. */
  others: Line[];
  /** How far a junction still moves towards its best place on each step, 1 at first; cold below `COLD`. */
  temperature: number;
  cold: boolean;
  junctions: number;
  /** How many steps the settling has taken: it ends after `MAX_STEPS`, whatever happens. */
  steps: number;
  /** The shapes the trees took (see `branching`): only a shape never seen keeps the settling going. */
  seen: Set<string>;
  /** Whether the trees were taken over from the last ones (see `carryOver`): they then hold to their shapes more. */
  carried?: boolean;
  /** How many times a new shape kept the settling warm: each time a little less (see `REHEAT_FADE`). */
  reheats: number;
}

/** How warm trees taken over from the last ones (see `carryOver`) start: they only have to follow the cards that moved. */
export const CARRIED_WARMTH = 0.04;

/** Where (`x`, `y`) stands once out of the cards (see `outOf`) and in the box the links of `tree` stand in. */
export function keptClear(state: Bundles, tree: Tree, x: number, y: number): [number, number] {
  const margin = state.clearance * state.unit;
  [x, y] = outOf(state.boxes, x, y, margin, tree);
  return tree.area ? [clamp(x, tree.area.x0 + margin, tree.area.x1 - margin), clamp(y, tree.area.y0 + margin, tree.area.y1 - margin)] : [x, y];
}

/** A new junction of `tree` at `at` (or the nearest point clear of the cards), free to move. */
export function junction(state: Bundles, tree: Tree, at: { x: number; y: number }): Knot {
  // never in a card, nor out of the box its links stand in, wherever it is made
  const [x, y] = keptClear(state, tree, at.x, at.y);
  const knot: Knot = { id: `join:${state.junctions++}`, x, y, flow: { x: 0, y: 0 }, moves: 'free', parent: null };
  tree.junctions.add(knot);
  return knot;
}

/** A line on the screen, from (`ax`, `ay`) to (`bx`, `by`). */
export interface Line {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

/** The knots under each knot, and how many links each knot's line to its parent carries. */
export function shapeOf(tree: Tree): { children: Map<Knot, Knot[]>; carried: Map<Knot, number> } {
  const children = new Map<Knot, Knot[]>();
  const carried = new Map<Knot, number>();
  for (const leaf of tree.leaves) {
    for (let knot: Knot | null = leaf.knot; knot && knot !== tree.root; knot = knot.parent) {
      carried.set(knot, (carried.get(knot) ?? 0) + 1);
      if (knot.parent && carried.get(knot) === 1) children.set(knot.parent, [...(children.get(knot.parent) ?? []), knot]);
    }
  }
  return { children, carried };
}

/**
 * A piece of a curved tree, from `from` (the way it leaves `knot`) to `into` (the way it reaches the knot's parent): as
 * straight as the cards allow, turning tight at its ends, a wider sweep only to keep off a card, or round one right on its way.
 */
export function curvedPiece(state: Bundles, tree: Tree, knot: Knot, from: End, into: End): { x: number; y: number }[] {
  const { links, unit } = state;
  const stub = ORTHO_STUB * unit;
  const margin = state.clearance * unit;
  const parent = knot.parent!;
  // the way through a junction, a door or the table is kept as it is; only a card's own end may give way to a straight line
  const kept = { start: knot.moves !== 'pinned', end: parent !== tree.root };
  // as straight as the cards allow: tight turns at its ends, a wider sweep only to keep off a card
  const length = Math.hypot(into.x - from.x, into.y - from.y);
  const own = ownCards(tree, links, knot);
  // the cards it may cross: those near it, as far as its widest sweep, or its way round a card, may take it
  const reach = length + BEND * stub + margin + stub;
  const nearby = boxesNear(state, Math.min(from.x, into.x) - reach, Math.min(from.y, into.y) - reach, Math.max(from.x, into.x) + reach, Math.max(from.y, into.y) + reach);
  // every line reaching one knot turns into it on one circle: lines meeting there the same way then never cross
  const arrive = arrival(tree, parent, stub);
  let best: { way: { x: number; y: number }[]; crossed: number } | null = null;
  for (const share of HANDLES) {
    const handle = share === 0 ? Math.min(BEND * stub, 0.5 * length) : share * length;
    const tried = curve(from, into, handle, kept, arrive);
    const crossed = crossings(tried, nearby, own, tree);
    if (!best || crossed < best.crossed) best = { way: tried, crossed };
    if (crossed === 0) break;
  }
  // a card right on its way: round it, through a point beside it, on the side that crosses the least
  if (best!.crossed > 0) {
    const wall = firstCrossed(best!.way, nearby, own, tree);
    if (wall) {
      const [dx, dy] = [into.x - from.x, into.y - from.y];
      const [ux, uy] = length > 1e-9 ? [dx / length, dy / length] : [0, -1];
      const reach = Math.abs(uy) * wall.halfWidth + Math.abs(ux) * wall.halfHeight + margin + stub;
      for (const side of [1, -1]) {
        const beside: End = { x: wall.x - uy * side * reach, y: wall.y + ux * side * reach, sx: ux, sy: uy };
        const handle = (a: End, b: End) => Math.min(BEND * stub, 0.5 * Math.hypot(b.x - a.x, b.y - a.y));
        const tried = [...curve(from, { ...beside, sx: -ux, sy: -uy }, handle(from, beside), { start: kept.start, end: true }), ...curve(beside, into, handle(beside, into), { start: true, end: kept.end }, arrive).slice(1)];
        const crossed = crossings(tried, nearby, own, tree);
        if (crossed < best!.crossed) best = { way: tried, crossed };
      }
    }
  }
  return best!.way;
}

/**
 * How far the handles reach of the lines coming into `parent`, all alike: as those of the shortest of them, so that they
 * all turn into it on the same circle, side by side, the lines from either side on either side of it.
 */
function arrival(tree: Tree, parent: Knot, stub: number): number {
  let shortest = BEND * stub;
  for (const knot of [...tree.leaves.map((leaf) => leaf.knot), ...tree.junctions]) {
    if (knot.parent === parent) shortest = Math.min(shortest, 0.5 * distance(knot, parent));
  }
  return shortest;
}

/**
 * The way each junction runs through: from where its lines come (the middle of the knots it gathers, each weighing as
 * the links it carries) on to its parent, halfway between the two, as a smooth curve runs through its points: its lines
 * share the turn on either side of it rather than breaking there, and each junction follows those next to it. Along
 * the screen's axes when the ways turn at right angles, towards the parent.
 */
export function setFlows(tree: Tree, orthogonal: boolean): void {
  const { children, carried } = shapeOf(tree);
  const unitOf = (dx: number, dy: number): { x: number; y: number } | null => {
    const length = Math.hypot(dx, dy);
    return length > 1e-9 ? { x: dx / length, y: dy / length } : null;
  };
  for (const knot of tree.junctions) {
    if (knot.moves !== 'free' || !knot.parent) continue;
    const [dx, dy] = [knot.parent.x - knot.x, knot.parent.y - knot.y];
    if (orthogonal) {
      knot.flow = Math.abs(dx) >= Math.abs(dy) ? { x: Math.sign(dx) || 1, y: 0 } : { x: 0, y: Math.sign(dy) || 1 };
      continue;
    }
    const out = unitOf(dx, dy) ?? { x: 0, y: -1 };
    const under = children.get(knot) ?? [];
    const total = under.reduce((sum, child) => sum + (carried.get(child) ?? 1), 0);
    const from = total > 0 ? under.reduce((at, child) => ({ x: at.x + (child.x * (carried.get(child) ?? 1)) / total, y: at.y + (child.y * (carried.get(child) ?? 1)) / total }), { x: 0, y: 0 }) : null;
    const into = from ? unitOf(knot.x - from.x, knot.y - from.y) : null;
    knot.flow = (into && unitOf(into.x + out.x, into.y + out.y)) ?? out;
  }
}

/**
 * Where (`x`, `y`) stands once out of the cards of `boxes` (grown by `margin`) it is in, across the nearest border; and
 * out of the frames of the clusters that hold none of the cards of `tree`: its lines run into the others' only to reach
 * their cards.
 */
export function outOf(boxes: readonly Box[], x: number, y: number, margin: number, tree: Tree): [number, number] {
  for (const box of boxes) {
    if (box.node === tree.common || !inDepth(box, tree, margin)) continue;
    const [halfWidth, halfHeight] = [box.halfWidth + margin, box.halfHeight + margin];
    const [dx, dy] = [x - box.x, y - box.y];
    if (Math.abs(dx) >= halfWidth || Math.abs(dy) >= halfHeight) continue;
    if (box.frame && tree.own.some((at) => Math.abs(at.x - box.x) < box.halfWidth && Math.abs(at.y - box.y) < box.halfHeight)) continue;
    const [outX, outY] = [halfWidth - Math.abs(dx), halfHeight - Math.abs(dy)];
    if (outX < outY) x = box.x + Math.sign(dx || 1) * (halfWidth + 1e-6);
    else y = box.y + Math.sign(dy || 1) * (halfHeight + 1e-6);
  }
  return [x, y];
}

/** The cards a piece of `tree` from `knot` may touch: the table it reaches, and the card of the link it leaves when it is a leaf. */
export function ownCards(tree: Tree, links: readonly Gathering[], knot: Knot): Set<GraphNode> {
  const own = new Set<GraphNode>([tree.common]);
  const leaf = tree.leaves.find((candidate) => candidate.knot === knot);
  if (leaf) {
    const link = links[leaf.index];
    own.add(link.source === tree.common ? link.target : link.source);
  }
  return own;
}

/** How many of the cards of `boxes` the way crosses, but those it joins (`own`) and the frames holding the cards of its tree. */
export function crossings(way: readonly { x: number; y: number }[], boxes: readonly Box[], own: ReadonlySet<GraphNode>, tree: Tree): number {
  // out of the box its links stand in: worse than any card crossed
  if (tree.area && leavesArea(way, tree.area)) return OUTSIDE;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const at of way) [x0, y0, x1, y1] = [Math.min(x0, at.x), Math.min(y0, at.y), Math.max(x1, at.x), Math.max(y1, at.y)];
  let crossed = 0;
  for (const box of boxes) {
    if (box.x + box.halfWidth < x0 || box.x - box.halfWidth > x1 || box.y + box.halfHeight < y0 || box.y - box.halfHeight > y1) continue;
    if (own.has(box.node) || !inDepth(box, tree, 0)) continue;
    if (box.frame && tree.own.some((at) => Math.abs(at.x - box.x) < box.halfWidth && Math.abs(at.y - box.y) < box.halfHeight)) continue;
    for (let at = 0; at + 1 < way.length; at++) {
      if (crossesBox(way[at].x, way[at].y, way[at + 1].x, way[at + 1].y, box, 0)) {
        crossed++;
        break;
      }
    }
  }
  return crossed;
}

/** The first card of `boxes` the way crosses, but those it joins and the frames holding the cards of its tree. */
function firstCrossed(way: readonly { x: number; y: number }[], boxes: readonly Box[], own: ReadonlySet<GraphNode>, tree: Tree): Box | null {
  for (let at = 0; at + 1 < way.length; at++) {
    for (const box of boxes) {
      if (own.has(box.node) || !inDepth(box, tree, 0)) continue;
      if (box.frame && tree.own.some((spot) => Math.abs(spot.x - box.x) < box.halfWidth && Math.abs(spot.y - box.y) < box.halfHeight)) continue;
      if (crossesBox(way[at].x, way[at].y, way[at + 1].x, way[at + 1].y, box, 0)) return box;
    }
  }
  return null;
}

/** The side of a cell of the grid the cards are found in (see `boxesNear`), in node radii. */
const GRID_CELL = 24;

/**
 * The cards and frames of `state` that may stand in the rectangle from (`x0`, `y0`) to (`x1`, `y1`): those in the cells
 * of a grid it covers. The grid is made once, the cards standing still while the trees settle.
 */
function boxesNear(state: Bundles, x0: number, y0: number, x1: number, y1: number): Box[] {
  const size = GRID_CELL * state.unit;
  if (!state.grid) {
    const grid = new Map<string, Box[]>();
    for (const box of state.boxes) {
      for (let i = Math.floor((box.x - box.halfWidth) / size); i <= Math.floor((box.x + box.halfWidth) / size); i++) {
        for (let j = Math.floor((box.y - box.halfHeight) / size); j <= Math.floor((box.y + box.halfHeight) / size); j++) {
          const key = `${i},${j}`;
          const cell = grid.get(key);
          if (cell) cell.push(box);
          else grid.set(key, [box]);
        }
      }
    }
    state.grid = grid;
  }
  const [i0, i1, j0, j1] = [Math.floor(x0 / size), Math.floor(x1 / size), Math.floor(y0 / size), Math.floor(y1 / size)];
  // a rectangle over many cells: every card, at once
  if ((i1 - i0 + 1) * (j1 - j0 + 1) > state.grid.size) return state.boxes;
  const found = new Set<Box>();
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const box of state.grid.get(`${i},${j}`) ?? []) found.add(box);
  return [...found];
}

export const screenOf = (at: THREE.Vector3, axes: ScreenAxes): { x: number; y: number } => ({ x: at.dot(axes.right), y: at.dot(axes.up) });

/**
 * The way a line leaves its knot: that of the knot, but for a card's own end in a curved tree, which leaves halfway
 * between straight out of its side and straight towards where it goes: no hook out of the card.
 */
export function leaving(knot: Knot, parent: Knot, orthogonal: boolean): End {
  const start: End = { x: knot.x, y: knot.y, sx: knot.flow.x, sy: knot.flow.y };
  if (orthogonal || knot.moves !== 'pinned' || (knot.flow.x === 0 && knot.flow.y === 0)) return start;
  const [dx, dy] = [parent.x - knot.x, parent.y - knot.y];
  const length = Math.hypot(dx, dy);
  if (length < 1e-9 || dx * knot.flow.x + dy * knot.flow.y <= 0) return start;
  const [bx, by] = [knot.flow.x + dx / length, knot.flow.y + dy / length];
  const half = Math.hypot(bx, by) || 1;
  return { ...start, sx: bx / half, sy: by / half };
}

/** How much more a line carrying more links may weigh: its weight is the number of links it carries to this power. Under 1, a shared line is cheaper per link: the links are drawn together. */
export const FLOW_POWER = 0.5;

/** Two junctions nearer each other than this many stubs are one: the links meet there at once, rather than in turns one after the other. */
export const ONE_JUNCTION = 4;

/** The point of the line from `a` to `b` nearest `p`. */
export function nearestOn(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): { x: number; y: number } {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const length2 = dx * dx + dy * dy;
  const t = length2 > 1e-12 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / length2, 0, 1) : 0;
  return { x: a.x + dx * t, y: a.y + dy * t };
}

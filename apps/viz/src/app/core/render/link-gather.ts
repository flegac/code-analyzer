import * as THREE from 'three';

import type { ProjectBlock } from '../cluster/project-block';
import type { GraphNode } from '../graph/graph-node';
import { crossesBox } from '../cluster/segment-box';
import { isAnnexBlock } from '../graph/vault';
import { type Area, type LayerBox, areaOnScreen, leavesArea, wallsAround } from './link-areas';
import { ORTHO_STUB, type Port, linkPorts } from './link-orthogonal';
import { type Rect, findPath } from './link-pathfind';
import { type ScreenAxes, oneWay, startsOnRow } from './link-span';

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
 * The way of a link drawn in a tree, from the border of its source to that of its target, and what it shares: the
 * pieces of the tree it runs along, from the common end (the table every link of the tree reaches) out to its own end.
 * The pieces nearest the common end are those it shares with the most links: each is drawn once, by the first link
 * that runs along it.
 */
export interface GatheredWay {
  points: THREE.Vector3[];
  /** The tree: one table, one side of it, one relation. */
  group: string;
  /** Which end of the way is the common one: its start (the source) or its end (the target). */
  common: 'start' | 'end';
  /** The pieces of the tree it runs along, from the common end out, each with how far from the common end it stops. */
  pieces: { id: string; to: number }[];
  /** How long the longest way of the tree is: the gradients of the tree are spread over it, from the common end. */
  span: number;
}

/** Points each piece of a curved tree is cut into. */
const SAMPLES = 16;
/** Room kept between a junction and the ends of the side of a layer, and between an end and the corners of its card, in node radii. */
const EDGE_ROOM = 2;
/**
 * How far the handles of a curved piece reach, as shares of the way between its ends, tried in turn: the shortest first,
 * so that a piece runs straight and turns tight at its ends (the junctions, the cards); a longer one only when the
 * straighter piece would cross a card. The shortest is at most `BEND` stubs long.
 */
const HANDLES = [0, 0.25, 0.5];
export const BEND = 3;
/** What a piece of a tree in one box costs when it leaves the box: more than the cards any piece would cross. */
const OUTSIDE = 1000;
/** What a turn of a right-angled piece costs, in node radii of length, and how many it may have. */
const TURN = 6;
const MAX_TURNS = 5;
/** Beyond this many pieces, the right-angled ones go by their simplest way: searching each costs too much. */
const MAX_SEARCHED = 600;
/** No junction nearer the common end than this many stubs: the links would meet only to part at once. */
const LEAST_TRUNK = 3;
/** How far towards the common end a junction stands at least, in stubs, past the ends it joins. */
const LEAST_STEP = 2;
/** Beyond this many ends in one tree, they are not joined by distance: finding the pairs costs too much. */
const MAX_JOINED = 60;
/** How near links must come to meet by default, in node radii. */
export const DEFAULT_BUNDLE = 8;

/** How far under the box of a layer its links to the annex gather, as a share of the room down to the first box of the annex. */
const GATHER_DROP = 0.35;

/**
 * Under each layer of a Data Vault, the line its links to the tables of the annex gather on: a little under its box,
 * across its width. Null when there is no annex under the layers.
 */
export function gatherLines(blocks: readonly ProjectBlock[]): Map<string, { left: number; right: number; y: number }> | null {
  const layers = blocks.filter((block) => !isAnnexBlock(block.id));
  const annexes = blocks.filter((block) => isAnnexBlock(block.id));
  if (layers.length === 0 || annexes.length === 0) return null;
  const bottom = Math.min(...layers.map((block) => block.center.y - block.height / 2));
  const top = Math.max(...annexes.map((block) => block.center.y + block.height / 2));
  const y = bottom - Math.max(0, bottom - top) * GATHER_DROP;
  return new Map(layers.map((block) => [block.id, { left: block.center.x - block.width / 2, right: block.center.x + block.width / 2, y }] as const));
}

interface Box {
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

/** Where a way leaves or reaches something: a point along the axes of the screen and the way out (±1 on one axis). */
export interface End {
  x: number;
  y: number;
  sx: number;
  sy: number;
}

const portA: Port = { at: new THREE.Vector3(), x: 0, y: 0, sx: 0, sy: 0, sided: false, low: 0, high: 0 };
const portB: Port = { at: new THREE.Vector3(), x: 0, y: 0, sx: 0, sy: 0, sided: false, low: 0, high: 0 };
const point = new THREE.Vector3();

const clamp = (value: number, low: number, high: number): number => (low > high ? (low + high) / 2 : Math.min(high, Math.max(low, value)));
const distance = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);

/** A point of a tree: a link's own end (a leaf), a junction, a layer's junction, or the common end (the root). */
interface Knot {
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
interface Leaf {
  index: number;
  knot: Knot;
  /** Its junction under a layer, when it follows the rule of a Data Vault. */
  layer?: Knot;
}

interface Tree {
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
 * The trees of the links that meet (see `gatherPaths`), as they first stand, to be settled step by step
 * (`relaxBundles`) and drawn (`bundleWays`).
 */
export function bundleLinks(
  links: readonly Gathering[],
  obstacles: readonly GraphNode[],
  axes: ScreenAxes,
  unit: number,
  orthogonal: boolean,
  clearance = 0.6,
  reach = 0,
): Bundles {
  const state: Bundles = { trees: [], links, axes: { right: axes.right.clone(), up: axes.up.clone() }, unit, orthogonal, clearance, reach, boxes: [], others: [], temperature: 1, cold: false, junctions: 0, steps: 0, seen: new Set<string>(), reheats: 0 };
  if (!links.some((link) => link.gather || (reach > 0 && link.bundle))) {
    state.cold = true;
    return state;
  }
  const stub = ORTHO_STUB * unit;
  const room = EDGE_ROOM * unit;
  const boxOf = (node: GraphNode): Box => boxOnScreen(node, axes);

  // the trees: the links reaching one table across one side, of one relation (and one row of it, when they start there)
  const trees = new Map<string, { common: GraphNode; commonIsSource: boolean; side: End; leaves: Leaf[]; layers: Map<string, Knot>; entry?: Knot }>();
  links.forEach((link, index) => {
    const { gather } = link;
    if (link.source === link.target || !(gather || (reach > 0 && link.bundle))) return;
    const commonIsSource = gather?.below === 'source';
    const [common, other] = commonIsSource ? [link.source, link.target] : [link.target, link.source];
    linkPorts(link.source, link.target, axes, unit, portA, portB);
    const keyed = startsOnRow(link.source, link.target) && portA.sided;
    const [commonPort, otherPort] = commonIsSource ? [portA, portB] : [portB, portA];
    // the common end: the row of the key when the links start there, the top of the table under a layer, else the side they reach
    const onRow = keyed && commonIsSource;
    // a tree coming into the box of its table by a door reaches the table across the side facing that door
    const side: End = onRow
      ? { x: portA.x, y: portA.y, sx: portA.sx, sy: portA.sy }
      : gather?.entry
        ? { x: 0, y: 0, sx: gather.entry.sx, sy: gather.entry.sy }
        : gather
          ? { x: 0, y: 0, sx: 0, sy: 1 }
          : { x: 0, y: 0, sx: Math.sign(commonPort.sx), sy: Math.sign(commonPort.sy) };
    // links going opposite ways never share a way: the common end is the source of them all, or the target of them all,
    // and they are all read the same way
    const way = `${commonIsSource ? 'from' : 'to'}${link.flip ? '\u0000read back' : ''}`;
    const key = `${common.id}\u0000${way}\u0000${link.relation ?? ''}\u0000${side.sx},${side.sy}${onRow ? `\u0000${Math.round(side.x * 1e3)},${Math.round(side.y * 1e3)}` : ''}`;
    const tree = trees.get(key) ?? { common, commonIsSource, side, leaves: [] as Leaf[], layers: new Map<string, Knot>(), entry: undefined as Knot | undefined };
    trees.set(key, tree);

    // at the door of its box: the junction of the box, as near the table as the door reaches; it may slide along the door
    let layer: Knot | undefined;
    if (gather) {
      layer = tree.layers.get(gather.key);
      if (!layer) {
        layer = doorKnot(`layer:${gather.key}`, gather.door, common, { x: gather.door.sx, y: gather.door.sy }, room, axes);
        tree.layers.set(gather.key, layer);
      }
      // and into the box of the table by its door, running inwards
      if (gather.entry && !tree.entry) tree.entry = doorKnot('entry', gather.entry, common, { x: -gather.entry.sx, y: -gather.entry.sy }, room, axes);
    }
    // the link's own end: on the row of its key when it starts there; under a layer, across the bottom of its card
    // towards the junction; else where the router would have it
    const otherKeyed = keyed && !commonIsSource;
    let end: End;
    if (otherKeyed || (!layer && otherPort.sided)) end = { x: otherPort.x, y: otherPort.y, sx: otherPort.sx, sy: otherPort.sy };
    else if (layer) {
      // across the side of its card that faces the way out of its box, as near the junction as that side allows
      const box = boxOf(other);
      const { x: sx, y: sy } = layer.flow;
      end = sy !== 0
        ? { x: clamp(layer.x, box.x - box.halfWidth + room, box.x + box.halfWidth - room), y: box.y + sy * box.halfHeight, sx: 0, sy }
        : { x: box.x + sx * box.halfWidth, y: clamp(layer.y, box.y - box.halfHeight + room, box.y + box.halfHeight - room), sx, sy: 0 };
    } else end = { x: otherPort.x, y: otherPort.y, sx: 0, sy: 0 };
    tree.leaves.push({ index, layer, knot: { id: `leaf:${index}`, x: end.x, y: end.y, flow: { x: end.sx, y: end.sy }, moves: 'pinned', parent: null } });
  });

  // the junctions keep out of the cards, the frames of the clusters, as the lines do
  state.boxes = obstacles.filter((node) => node.meshes?.cardExtent?.() && Number.isFinite(node.x + node.y + node.z)).map(boxOf);

  for (const [group, found] of trees) {
    if (found.leaves.length < 2 && found.layers.size === 0) continue;
    // the root: where the tree reaches the table, across its side, as near the ends as the side allows
    const box = boxOf(found.common);
    const { side } = found;
    const tops = found.entry ? [found.entry] : [...found.layers.values(), ...found.leaves.filter((leaf) => !leaf.layer).map((leaf) => leaf.knot)];
    const mean = (pick: (knot: Knot) => number): number => tops.reduce((sum, knot) => sum + pick(knot), 0) / tops.length;
    const rootAt =
      side.x !== 0 || side.y !== 0
        ? { x: side.x, y: side.y }
        : side.sy !== 0
          ? { x: clamp(mean((knot) => knot.x), box.x - box.halfWidth + room, box.x + box.halfWidth - room), y: box.y + side.sy * box.halfHeight }
          : side.sx !== 0
            ? { x: box.x + side.sx * box.halfWidth, y: clamp(mean((knot) => knot.y), box.y - box.halfHeight + room, box.y + box.halfHeight - room) }
            : { x: box.x, y: box.y };
    const root: Knot = { id: 'root', ...rootAt, flow: { x: -side.sx, y: -side.sy }, moves: 'pinned', parent: null };
    const ownBoxes = [boxOf(found.common), ...found.leaves.map((leaf) => boxOf(links[leaf.index].source === found.common ? links[leaf.index].target : links[leaf.index].source))];
    const depths = ownBoxes.map((box) => box.depth);
    const tree: Tree = {
      group,
      common: found.common,
      commonIsSource: found.commonIsSource,
      root,
      leaves: found.leaves,
      layers: found.layers,
      junctions: new Set(found.layers.values()),
      own: ownBoxes.map(({ x, y }) => ({ x, y })),
      depth: { low: Math.min(...depths), high: Math.max(...depths) },
    };
    // a tree whose links all stand in one box keeps in it
    const shared = links[found.leaves[0].index].box;
    if (shared && found.leaves.every((leaf) => links[leaf.index].box === shared)) tree.area = areaOnScreen(shared, found.common.z, axes);

    // the ends of each layer meet under it, then the layers and the other ends meet towards the table
    const join = (knots: Knot[], towards: Knot): void => {
      const pool = [...knots];
      while (reach > 0 && pool.length >= 2 && pool.length <= MAX_JOINED) {
        let best: { a: number; b: number; at: { x: number; y: number }; when: number; apart: number } | null = null;
        for (let a = 0; a < pool.length; a++) {
          for (let b = a + 1; b < pool.length; b++) {
            const [p, q] = [pool[a], pool[b]];
            const apart = distance(p, q);
            // going straight to the common end, two ways come within `reach` this far along (0: already, 1: at the end)
            const way = (distance(p, towards) + distance(q, towards)) / 2;
            const when = Math.max(apart <= reach ? 0 : 1 - reach / apart, way > 1e-9 ? Math.min(0.5, (LEAST_STEP * stub) / way) : 0);
            const at = { x: (p.x + q.x) / 2 + (towards.x - (p.x + q.x) / 2) * when, y: (p.y + q.y) / 2 + (towards.y - (p.y + q.y) / 2) * when };
            if (distance(at, towards) < LEAST_TRUNK * stub) continue;
            if (!best || when < best.when - 1e-9 || (Math.abs(when - best.when) <= 1e-9 && apart < best.apart)) best = { a, b, at, when, apart };
          }
        }
        if (!best) break;
        const knot = junction(state, tree, best.at);
        pool[best.a].parent = knot;
        pool[best.b].parent = knot;
        pool.splice(best.b, 1);
        pool.splice(best.a, 1, knot);
      }
      for (const knot of pool) knot.parent = towards;
    };
    for (const layer of tree.layers.values()) join(tree.leaves.filter((leaf) => leaf.layer === layer).map((leaf) => leaf.knot), layer);
    // the boxes meet at the door into the table's box, if the tree has one, then everything meets towards the table
    const entry = found.entry;
    if (entry) {
      tree.junctions.add(entry);
      join([...tree.layers.values()], entry);
    }
    join([...(entry ? [entry] : tree.layers.values()), ...tree.leaves.filter((leaf) => !leaf.layer).map((leaf) => leaf.knot)], root);
    // the way each junction runs through, from the first step on
    setFlows(tree, orthogonal);
    state.trees.push(tree);
  }
  // the links in no tree, which the junctions keep clear of
  const inTrees = new Set(state.trees.flatMap((tree) => tree.leaves.map((leaf) => leaf.index)));
  if (state.trees.length > 0) {
    links.forEach((link, index) => {
      if (inTrees.has(index) || link.source === link.target) return;
      linkPorts(link.source, link.target, axes, unit, portA, portB);
      state.others.push({ ax: portA.x, ay: portA.y, bx: portB.x, by: portB.y });
    });
  }
  state.cold = state.trees.every((tree) => tree.junctions.size === 0);
  return state;
}

/**
 * The knot of a door (see `Door`): on its line, as near `near` as the door reaches (`room` kept from its ends),
 * sliding along it; a line leaves it running `flow`.
 */
function doorKnot(id: string, door: Door, near: GraphNode, flow: { x: number; y: number }, room: number, axes: ScreenAxes): Knot {
  const across = door.sy !== 0;
  const [low, high] = [door.low + room, door.high - room];
  const along = clamp(across ? near.x : near.y, low, high);
  const at = screenOf(across ? point.set(along, door.at, near.z) : point.set(door.at, along, near.z), axes);
  // the ends of the door on the screen, along the axis the knot slides on
  const ends = [low, high].map((value) => screenOf(across ? point.set(value, door.at, near.z) : point.set(door.at, value, near.z), axes));
  const axis = Math.abs(ends[1].x - ends[0].x) >= Math.abs(ends[1].y - ends[0].y) ? 'x' : 'y';
  const [a, b] = ends.map((end) => end[axis]);
  return { id, ...at, flow, moves: 'slides', axis, low: Math.min(a, b), high: Math.max(a, b), parent: null };
}

/** How warm trees taken over from the last ones (see `carryOver`) start: they only have to follow the cards that moved. */
const CARRIED_WARMTH = 0.04;
/** How far the ends of a tree may have moved, in node radii (or the reach of the trees, if more), for its shape to be taken over. */
const CARRY_REACH = 4;
/**
 * How much more trees taken over hold to their shapes: lines meet only once this much nearer than `reach`, and take
 * another knot only when it makes them this much cheaper again. Cards moving a little do not have the trees branch anew.
 */
const CARRIED_HOLD = 0.7;

/**
 * Takes over the shapes the trees had in `previous` (the same links, worked out again because the cards moved, or the
 * view turned a little): each tree of `next` gathering the same links as one of `previous` branches as it did, its
 * junctions where they stood, and settles from there, a little warm, rather than from the start. Its ends (the cards)
 * stand where they stand now. The trees then follow the cards rather than being drawn anew at every move.
 */
export function carryOver(next: Bundles, previous: Bundles | null): void {
  if (!previous || next.cold || previous.orthogonal !== next.orthogonal || previous.links.length !== next.links.length) return;
  const before = new Map(previous.trees.map((tree) => [tree.group, tree] as const));
  let carried = false;
  // the view may have turned since: a point of the old screen goes back into the scene, as deep as the cards it stands
  // for, and onto the screen as it is now
  const [right, up] = [previous.axes.right, previous.axes.up];
  const forward = new THREE.Vector3().crossVectors(right, up).normalize();
  const depthOf = (node: GraphNode): number => forward.x * node.x + forward.y * node.y + forward.z * node.z;
  const scene = new THREE.Vector3();
  const now = (x: number, y: number, depth: number): { x: number; y: number } => {
    scene.copy(right).multiplyScalar(x).addScaledVector(up, y).addScaledVector(forward, depth);
    return screenOf(scene, next.axes);
  };
  for (const tree of next.trees) {
    const old = before.get(tree.group);
    if (!old) continue;
    // how deep each old knot stands: an end as its card, the table as its own, a junction as the ends it gathers
    const depths = new Map<Knot, number[]>();
    const rootDepth = depthOf(old.common);
    for (const leaf of old.leaves) {
      const link = previous.links[leaf.index];
      const depth = depthOf(link.source === old.common ? link.target : link.source);
      for (let knot: Knot | null = leaf.knot; knot && knot !== old.root; knot = knot.parent) depths.set(knot, [...(depths.get(knot) ?? []), depth]);
    }
    const moved = (knot: Knot): { x: number; y: number } => {
      const known = depths.get(knot);
      return now(knot.x, knot.y, known && knot.moves !== 'slides' ? known.reduce((sum, depth) => sum + depth, 0) / known.length : rootDepth);
    };
    const ends = (of: Tree): string => of.leaves.map((leaf) => leaf.index).sort((a, b) => a - b).join(',');
    if (ends(old) !== ends(tree) || [...old.layers.keys()].sort().join() !== [...tree.layers.keys()].sort().join()) continue;
    // only when its ends moved a little: moved far (another view, the view turned much), the old shape means nothing
    const byIndex = new Map(tree.leaves.map((leaf) => [leaf.index, leaf.knot] as const));
    const far = Math.max(next.reach, CARRY_REACH * next.unit);
    if (distance(moved(old.root), tree.root) > far || old.leaves.some((leaf) => distance(moved(leaf.knot), byIndex.get(leaf.index)!) > far)) continue;
    // the knots that stay (the ends, the doors, the table) are the new ones; the junctions are made again where they were
    const knots = new Map<Knot, Knot>([[old.root, tree.root]]);
    for (const leaf of old.leaves) knots.set(leaf.knot, byIndex.get(leaf.index)!);
    const byId = new Map([...tree.junctions].filter((knot) => knot.moves !== 'free').map((knot) => [knot.id, knot] as const));
    const junctions = new Set<Knot>([...tree.junctions].filter((knot) => knot.moves !== 'free'));
    let whole = true;
    for (const knot of old.junctions) {
      if (knot.moves !== 'free') {
        const same = byId.get(knot.id);
        if (!same) whole = false;
        else knots.set(knot, same);
        continue;
      }
      const made: Knot = { id: `join:${next.junctions++}`, ...moved(knot), flow: { ...knot.flow }, moves: 'free', parent: null };
      knots.set(knot, made);
      junctions.add(made);
    }
    if (!whole) continue;
    for (const [from, to] of knots) if (from.parent) to.parent = knots.get(from.parent) ?? tree.root;
    tree.junctions = junctions;
    setFlows(tree, next.orthogonal);
    carried = true;
  }
  if (!carried) return;
  next.temperature = Math.min(next.temperature, CARRIED_WARMTH);
  next.carried = true;
  next.cold = next.trees.every((tree) => tree.junctions.size === 0);
}

/** Where (`x`, `y`) stands once out of the cards (see `outOf`) and in the box the links of `tree` stand in. */
function keptClear(state: Bundles, tree: Tree, x: number, y: number): [number, number] {
  const margin = state.clearance * state.unit;
  [x, y] = outOf(state.boxes, x, y, margin, tree);
  return tree.area ? [clamp(x, tree.area.x0 + margin, tree.area.x1 - margin), clamp(y, tree.area.y0 + margin, tree.area.y1 - margin)] : [x, y];
}

/** A new junction of `tree` at `at` (or the nearest point clear of the cards), free to move. */
function junction(state: Bundles, tree: Tree, at: { x: number; y: number }): Knot {
  // never in a card, nor out of the box its links stand in, wherever it is made
  const [x, y] = keptClear(state, tree, at.x, at.y);
  const knot: Knot = { id: `join:${state.junctions++}`, x, y, flow: { x: 0, y: 0 }, moves: 'free', parent: null };
  tree.junctions.add(knot);
  return knot;
}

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

/** A line on the screen, from (`ax`, `ay`) to (`bx`, `by`). */
interface Line {
  ax: number;
  ay: number;
  bx: number;
  by: number;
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

/** The knots under each knot, and how many links each knot's line to its parent carries. */
function shapeOf(tree: Tree): { children: Map<Knot, Knot[]>; carried: Map<Knot, number> } {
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
 * A piece of a curved tree, from `from` (the way it leaves `knot`) to `into` (the way it reaches the knot's parent): as
 * straight as the cards allow, turning tight at its ends, a wider sweep only to keep off a card, or round one right on its way.
 */
function curvedPiece(state: Bundles, tree: Tree, knot: Knot, from: End, into: End): { x: number; y: number }[] {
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

/**
 * The way each junction runs through: from where its lines come (the middle of the knots it gathers, each weighing as
 * the links it carries) on to its parent, halfway between the two, as a smooth curve runs through its points: its lines
 * share the turn on either side of it rather than breaking there, and each junction follows those next to it. Along
 * the screen's axes when the ways turn at right angles, towards the parent.
 */
function setFlows(tree: Tree, orthogonal: boolean): void {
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

/**
 * Where (`x`, `y`) stands once out of the cards of `boxes` (grown by `margin`) it is in, across the nearest border; and
 * out of the frames of the clusters that hold none of the cards of `tree`: its lines run into the others' only to reach
 * their cards.
 */
function outOf(boxes: readonly Box[], x: number, y: number, margin: number, tree: Tree): [number, number] {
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

/**
 * The ways of the links drawn in trees, as the trees stand, in the scene, from the border of their source to that of
 * their target; null for the others. Right-angled pieces go round the cards once the trees are settled (`final`);
 * while they settle, they take their simplest way, which is quick to find.
 */
export function bundleWays(state: Bundles, final = state.cold): (GatheredWay | null)[] {
  const { links, axes, unit, orthogonal } = state;
  const ways: (GatheredWay | null)[] = links.map(() => null);
  const stub = ORTHO_STUB * unit;
  const boxes = orthogonal && final ? state.boxes : [];
  const margin = state.clearance * unit;
  let searched = 0;
  const spans = new Map<string, number>();
  for (const tree of state.trees) {
    const { root, group } = tree;
    setFlows(tree, orthogonal);
    // each piece of the tree, from a knot to its parent, worked out once
    const pieces = new Map<Knot, { x: number; y: number }[]>();
    const pieceOf = (knot: Knot): { x: number; y: number }[] => {
      const known = pieces.get(knot);
      if (known) return known;
      const parent = knot.parent!;
      const from: End = leaving(knot, knot.parent!, orthogonal);
      // a line reaches its parent running the way the parent runs on: the lines meeting there leave it as one
      const into: End = { x: parent.x, y: parent.y, sx: -parent.flow.x, sy: -parent.flow.y };
      let way: { x: number; y: number }[];
      if (!orthogonal) {
        way = curvedPiece(state, tree, knot, from, into);
      }
      else {
        const found = final && searched++ < MAX_SEARCHED ? findPath(from, into, rectsFor(from, into, boxes, knot, tree, links, state.clearance * unit, stub), stub, TURN * unit, MAX_TURNS) : null;
        const simple = straighten(elbows(from, into, stub));
        // the way that crosses the fewest cards, then turns the least, then is the shortest: the way found round the
        // cards, or the simplest one when it does no worse (no detour for nothing)
        if (!found) way = simple;
        else {
          const round = straighten(found.xs.map((x, at) => ({ x, y: found.ys[at] })));
          const own = ownCards(tree, links, knot);
          const score = (candidate: { x: number; y: number }[]) => [crossings(candidate, state.boxes, own, tree), turning(candidate), lengthOf2(candidate)];
          const [a, b] = [score(simple), score(round)];
          const better = a[0] !== b[0] ? a[0] < b[0] : Math.abs(a[1] - b[1]) > 1e-6 ? a[1] < b[1] : a[2] <= b[2];
          way = better ? simple : round;
        }
      }
      pieces.set(knot, way);
      return way;
    };

    // the way of each link: its pieces from its own end to the root, the distances counted from the root
    const anchor = new THREE.Vector3(tree.common.x, tree.common.y, tree.common.z);
    const origin = screenOf(anchor, axes);
    // how deep in the scene each knot stands, across the screen: each end as deep as its card, the table as its own, a
    // door as the table, a junction as the mean of the ends it gathers. A tree laid out in space then stands among the
    // cards it joins, rather than flat in the plane of its table, out of the graph as soon as the view turns
    const forward = new THREE.Vector3().crossVectors(axes.right, axes.up).normalize();
    const depthOf = (node: GraphNode): number => forward.x * node.x + forward.y * node.y + forward.z * node.z;
    const rootDepth = depthOf(tree.common);
    const depths = new Map<Knot, { sum: number; count: number }>();
    for (const leaf of tree.leaves) {
      const link = links[leaf.index];
      const depth = depthOf(link.source === tree.common ? link.target : link.source);
      depths.set(leaf.knot, { sum: depth, count: 1 });
      for (let knot = leaf.knot.parent; knot && knot !== root; knot = knot.parent) {
        if (knot.moves !== 'free') continue;
        const known = depths.get(knot) ?? { sum: 0, count: 0 };
        depths.set(knot, { sum: known.sum + depth, count: known.count + 1 });
      }
    }
    const depthAt = (knot: Knot): number => {
      const known = depths.get(knot);
      return known && known.count > 0 ? known.sum / known.count : rootDepth;
    };
    /** The depth of each point of the piece from `knot` to its parent: from the one to the other, along the piece. */
    const pieceDepths = (knot: Knot, piece: readonly { x: number; y: number }[]): number[] => {
      const [from, to] = [depthAt(knot), depthAt(knot.parent!)];
      const total = lengthOf2(piece);
      let along = 0;
      return piece.map((at, index) => {
        if (index > 0) along += distance(piece[index - 1], at);
        return total > 1e-12 ? from + ((to - from) * along) / total : from;
      });
    };
    for (const leaf of tree.leaves) {
      // a link that meets no other on its way keeps the way the router finds, round the cards; one under a layer meets there
      if (leaf.knot.parent === root && !leaf.layer) continue;
      const path: Knot[] = [];
      for (let knot: Knot | null = leaf.knot; knot && knot !== root; knot = knot.parent) path.push(knot);
      if (path[path.length - 1]?.parent !== root) continue;
      const corners: { x: number; y: number }[] = [];
      const deep: number[] = [];
      const lengths: number[] = [];
      for (const knot of path) {
        const piece = pieceOf(knot);
        const depth = pieceDepths(knot, piece);
        corners.push(...(corners.length > 0 ? piece.slice(1) : piece));
        deep.push(...(deep.length > 0 ? depth.slice(1) : depth));
        lengths.push(lengthOf2(piece));
      }
      // from the root out: each piece stops this far from the common end
      const ids = path.map((knot) => `${group}\u0000${knot.id}`).reverse();
      let to = 0;
      const shared = lengths.reverse().map((length, at) => ({ id: ids[at], to: (to += length) }));
      const points = corners.map((at, index) =>
        anchor.clone().addScaledVector(axes.right, at.x - origin.x).addScaledVector(axes.up, at.y - origin.y).addScaledVector(forward, deep[index] - rootDepth),
      );
      // the corners run from the link's own end to the common end: from source to target unless the common end is the source
      if (tree.commonIsSource) points.reverse();
      ways[leaf.index] = { points, group, common: tree.commonIsSource ? 'start' : 'end', pieces: shared, span: 0 };
      spans.set(group, Math.max(spans.get(group) ?? 0, to));
    }
  }
  // the gradients of a tree are spread over its longest way, so that a piece has one colour whichever link draws it
  for (const way of ways) if (way) way.span = spans.get(way.group)!;
  return ways;
}

/**
 * The ways of the links drawn in trees, at once: the trees as they first stand, settled to the end, drawn (see
 * `bundleLinks`, `relaxBundles`, `bundleWays`). The links reaching one table across one side of it, of one relation,
 * make a tree when they are two or more (`bundle`) or follow the rule of a Data Vault (`gather`): two ends, or two
 * junctions, meet as soon as their ways to the table come within `reach` of each other. `orthogonal`, the pieces of the
 * trees turn at right angles round the cards (`obstacles`); otherwise they are curves, which meet at a junction running
 * the same way. Null for the links in no tree, which the router routes on its own.
 */
export function gatherPaths(
  links: readonly Gathering[],
  obstacles: readonly GraphNode[],
  axes: ScreenAxes,
  unit: number,
  orthogonal: boolean,
  clearance = 0.6,
  reach = 0,
): (GatheredWay | null)[] {
  const state = bundleLinks(links, obstacles, axes, unit, orthogonal, clearance, reach);
  while (!state.cold) relaxBundles(state);
  state.cold = true;
  return bundleWays(state, true);
}

/** The cards a piece of `tree` from `knot` may touch: the table it reaches, and the card of the link it leaves when it is a leaf. */
function ownCards(tree: Tree, links: readonly Gathering[], knot: Knot): Set<GraphNode> {
  const own = new Set<GraphNode>([tree.common]);
  const leaf = tree.leaves.find((candidate) => candidate.knot === knot);
  if (leaf) {
    const link = links[leaf.index];
    own.add(link.source === tree.common ? link.target : link.source);
  }
  return own;
}

/** How many of the cards of `boxes` the way crosses, but those it joins (`own`) and the frames holding the cards of its tree. */
function crossings(way: readonly { x: number; y: number }[], boxes: readonly Box[], own: ReadonlySet<GraphNode>, tree: Tree): number {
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

/** A node as the screen shows it. */
function boxOnScreen(node: GraphNode, axes: ScreenAxes): Box {
  const extent = node.meshes?.cardExtent?.();
  const { x, y } = screenOf(point.set(node.x, node.y, node.z), axes);
  const [halfWidth, halfHeight] = [(extent?.width ?? 0) / 2, (extent?.height ?? 0) / 2];
  const depth = point.dot(forwardOf(axes, across));
  return { node, x, y, halfWidth, halfHeight, frame: node.meshes?.isFrame === true, depth, deep: Math.max(halfWidth, halfHeight) };
}

const across = new THREE.Vector3();
/** The way across the screen, away from the viewer or towards: square to both its axes. */
const forwardOf = (axes: ScreenAxes, into: THREE.Vector3): THREE.Vector3 => into.crossVectors(axes.right, axes.up).normalize();

const screenOf = (at: THREE.Vector3, axes: ScreenAxes): { x: number; y: number } => ({ x: at.dot(axes.right), y: at.dot(axes.up) });

/** What a right-angled piece goes round: the cards near it, but neither the cards it joins nor the frames holding them. */
function rectsFor(a: End, b: End, boxes: readonly Box[], from: Knot, tree: Tree, links: readonly Gathering[], margin: number, stub: number): Rect[] {
  // the card a leaf stands on is the other end of its link
  const leaf = tree.leaves.find((candidate) => candidate.knot === from);
  const own = new Set<GraphNode>([tree.common]);
  if (leaf) {
    const link = links[leaf.index];
    own.add(link.source === tree.common ? link.target : link.source);
  }
  const pad = 12 * stub;
  const [x0, x1, y0, y1] = [Math.min(a.x, b.x) - pad, Math.max(a.x, b.x) + pad, Math.min(a.y, b.y) - pad, Math.max(a.y, b.y) + pad];
  const rects: Rect[] = [];
  const holds = (box: Box, end: End): boolean => Math.abs(end.x - box.x) <= box.halfWidth + 1e-6 && Math.abs(end.y - box.y) <= box.halfHeight + 1e-6;
  for (const box of boxes) {
    if (box.x + box.halfWidth < x0 || box.x - box.halfWidth > x1 || box.y + box.halfHeight < y0 || box.y - box.halfHeight > y1) continue;
    if (box.frame && (holds(box, a) || holds(box, b))) continue;
    // the cards it joins are in the way only where the piece would go back over them
    const extra = own.has(box.node) ? 0 : margin;
    rects.push({ x0: box.x - box.halfWidth - extra, y0: box.y - box.halfHeight - extra, x1: box.x + box.halfWidth + extra, y1: box.y + box.halfHeight + extra });
  }
  // a tree in one box goes round inside it
  if (tree.area) rects.push(...wallsAround(tree.area));
  return rects;
}

/**
 * The way a line leaves its knot: that of the knot, but for a card's own end in a curved tree, which leaves halfway
 * between straight out of its side and straight towards where it goes: no hook out of the card.
 */
function leaving(knot: Knot, parent: Knot, orthogonal: boolean): End {
  const start: End = { x: knot.x, y: knot.y, sx: knot.flow.x, sy: knot.flow.y };
  if (orthogonal || knot.moves !== 'pinned' || (knot.flow.x === 0 && knot.flow.y === 0)) return start;
  const [dx, dy] = [parent.x - knot.x, parent.y - knot.y];
  const length = Math.hypot(dx, dy);
  if (length < 1e-9 || dx * knot.flow.x + dy * knot.flow.y <= 0) return start;
  const [bx, by] = [knot.flow.x + dx / length, knot.flow.y + dy / length];
  const half = Math.hypot(bx, by) || 1;
  return { ...start, sx: bx / half, sy: by / half };
}

/** How long a way is, in the scene. */
const lengthOf = (points: readonly THREE.Vector3[]): number => {
  let length = 0;
  for (let at = 0; at + 1 < points.length; at++) length += points[at].distanceTo(points[at + 1]);
  return length;
};

/** How long a way is, on the screen. */
const lengthOf2 = (points: readonly { x: number; y: number }[]): number => {
  let length = 0;
  for (let at = 0; at + 1 < points.length; at++) length += distance(points[at], points[at + 1]);
  return length;
};

/** The point `t` of the way along `points` (0 at the first, 1 at the last), by length. */
export function alongPolyline(points: readonly THREE.Vector3[], t: number, into: THREE.Vector3): THREE.Vector3 {
  let left = Math.max(0, Math.min(1, t)) * lengthOf(points);
  for (let at = 0; at + 1 < points.length; at++) {
    const length = points[at].distanceTo(points[at + 1]);
    if (left <= length || at + 2 === points.length) return into.lerpVectors(points[at], points[at + 1], length > 1e-12 ? Math.min(1, left / length) : 0);
    left -= length;
  }
  return into.copy(points[0]);
}

/**
 * How far from the common end the drawing of a link starts: the pieces of its tree already drawn by the links before it
 * (`drawn`), which are those nearest the common end. Adds its own pieces to `drawn`.
 */
export function drawnUpTo(way: GatheredWay, drawn: Set<string>): number {
  let cut = 0;
  for (const piece of way.pieces) {
    if (!drawn.has(piece.id)) break;
    cut = piece.to;
  }
  for (const piece of way.pieces) drawn.add(piece.id);
  return cut;
}

/**
 * Where a link of a tree puts the point `progress` of the way along its drawing (0 at its source, 1 at its target): at
 * the distance from the common end that the same progress has on the longest way of its tree. The colour of a point of
 * the drawing follows its progress: placed so, the points of a piece stand at one place and take one colour, whichever
 * link draws it. The part of the way nearer the common end than `cut`, drawn by another link, is gathered on the point
 * at `cut`, so that each piece is drawn once.
 */
export function gatheredPoint(way: GatheredWay, progress: number, cut: number, into: THREE.Vector3): THREE.Vector3 {
  const length = lengthOf(way.points);
  if (length < 1e-12) return into.copy(way.points[0]);
  const fromCommon = (way.common === 'end' ? 1 - progress : progress) * way.span;
  const kept = Math.min(length, Math.max(fromCommon, cut));
  return alongPolyline(way.points, way.common === 'end' ? 1 - kept / length : kept / length, into);
}

/**
 * The points a link of a tree is drawn through, from its source to its target, and where each stands in its gradient
 * (`progress`, 0 at the source end of the longest way of its tree, 1 at its target end): the points of its way, dense
 * where it turns, from `cut` (the part nearer the common end being drawn by another link) to its own end; at most
 * `budget` + 1 of them, taken evenly among them when there are more.
 */
export function treeVertices(way: GatheredWay, cut: number, budget: number): { points: THREE.Vector3[]; progress: number[] } {
  const { points } = way;
  // how far from the common end each point stands
  const along = points.map(() => 0);
  const fromStart = way.common === 'start';
  for (let at = 1; at < points.length; at++) {
    const [index, previous] = fromStart ? [at, at - 1] : [points.length - 1 - at, points.length - at];
    along[index] = along[previous] + points[index].distanceTo(points[previous]);
  }
  const kept: { point: THREE.Vector3; d: number }[] = [];
  for (let at = 0; at < points.length; at++) {
    if (along[at] >= cut - 1e-9) kept.push({ point: points[at], d: along[at] });
  }
  // the point where the drawing starts, on the piece that crosses `cut`
  if (cut > 1e-9) {
    for (let at = 0; at + 1 < points.length; at++) {
      const [a, b] = [along[at], along[at + 1]];
      if ((a - cut) * (b - cut) < 0) {
        const point = points[at].clone().lerp(points[at + 1], (cut - a) / (b - a));
        const place = fromStart ? 0 : kept.length;
        kept.splice(place, 0, { point, d: cut });
        break;
      }
    }
  }
  let chosen = kept;
  if (kept.length - 1 > budget) chosen = Array.from({ length: budget + 1 }, (_, k) => kept[Math.round((k * (kept.length - 1)) / budget)]);
  const span = Math.max(way.span, 1e-9);
  return { points: chosen.map(({ point }) => point), progress: chosen.map(({ d }) => (fromStart ? d / span : 1 - d / span)) };
}

/** A curve from `a` to `b`, leaving `a` across its way out and reaching `b` against its way out, its handles `reach` long, cut into `SAMPLES` pieces. */
export function curve(a: End, b: End, reach: number, keep: { start?: boolean; end?: boolean } = {}, endReach = reach): { x: number; y: number }[] {
  const handle = Math.max(1e-6, reach);
  // turning one way only: a curve that would make an S runs straight, or bends once
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const [hx, hy] = [(b.x - a.x) / length, (b.y - a.y) / length];
  // the way through a junction or a door is that of every line meeting there: it is kept, or the lines would break there
  const [alignA, alignB] = oneWay(a.x, a.y, b.x, b.y, a.sx, a.sy, b.sx, b.sy).map((align, at) => align && !(at === 0 ? keep.start : keep.end));
  const [ux, uy] = alignA ? [hx, hy] : [a.sx, a.sy];
  const [vx, vy] = alignB ? [-hx, -hy] : [b.sx, b.sy];
  // a turn at each end, tight, and a straight line between them: the shortest way that never breaks
  const turns = arcsAndLine(a, { x: ux, y: uy }, b, { x: -vx, y: -vy }, handle * TURN_RADIUS, Math.max(1e-6, endReach) * TURN_RADIUS);
  if (turns) return turns;
  // the ends too near for such turns: one smooth curve
  const [p1x, p1y, p2x, p2y] = [a.x + ux * handle, a.y + uy * handle, b.x + vx * handle, b.y + vy * handle];
  const points: { x: number; y: number }[] = [];
  for (let step = 0; step <= SAMPLES; step++) {
    const t = step / SAMPLES;
    const u = 1 - t;
    const [w0, w1, w2, w3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    points.push({ x: w0 * a.x + w1 * p1x + w2 * p2x + w3 * b.x, y: w0 * a.y + w1 * p1y + w2 * p2y + w3 * b.y });
  }
  return points;
}

/** How tight the turns of a piece are: their radius, as a share of its handles. */
const TURN_RADIUS = 0.5;
/** How far an arc turns between two of its points. */
const ARC_STEP = Math.PI / 16;
/** Beyond this much turning in all, a way of arcs and a line is a loop: the smooth curve is drawn instead. */
const MOST_TURNING = 1.2 * Math.PI;

/**
 * The shortest way from `a`, heading `from`, to `b`, heading `to` on reaching it, made of an arc of a circle of `radius`,
 * a straight line, and another arc: it turns only where it must, tightly, and runs straight in between, its heading never
 * breaking. Null when no such way turns less than `MOST_TURNING` (the ends too near for the turns).
 */
export function arcsAndLine(a: { x: number; y: number }, from: { x: number; y: number }, b: { x: number; y: number }, to: { x: number; y: number }, radius: number, endRadius = radius): { x: number; y: number }[] | null {
  const best = shortestTurns(a, from, b, to, radius, endRadius);
  if (!best) return null;
  const points: { x: number; y: number }[] = [];
  const push = (at: { x: number; y: number }): void => {
    const last = points[points.length - 1];
    if (!last || Math.hypot(at.x - last.x, at.y - last.y) > 1e-9) points.push(at);
  };
  // along an arc round `c`, turning `side`, from heading `h` on by `arc`
  const along = (c: { x: number; y: number }, side: number, h: number, arc: number, r: number): void => {
    const steps = Math.max(1, Math.ceil(arc / ARC_STEP));
    for (let step = 0; step <= steps; step++) {
      const at = h + (side * arc * step) / steps;
      push({ x: c.x + side * r * Math.sin(at), y: c.y - side * r * Math.cos(at) });
    }
  };
  push(a);
  along(best.c1, best.s1, best.ha, best.arc1, best.r1);
  along(best.c2, best.s2, best.ht, best.arc2, best.r2);
  push(b);
  return points;
}

/** How long the way of `arcsAndLine` is, and how much it turns (in radians); null when there is none. */
export function wayLength(a: { x: number; y: number }, from: { x: number; y: number }, b: { x: number; y: number }, to: { x: number; y: number }, radius: number): { length: number; turning: number } | null {
  const best = shortestTurns(a, from, b, to, radius);
  return best && { length: best.length, turning: best.turning };
}

interface Turns {
  r1: number;
  r2: number;
  ha: number;
  length: number;
  turning: number;
  c1: { x: number; y: number };
  s1: number;
  c2: { x: number; y: number };
  s2: number;
  ht: number;
  arc1: number;
  arc2: number;
}

/** The turns and the line of `arcsAndLine`: of the four ways (each turn to the left or the right), the shortest. */
function shortestTurns(a: { x: number; y: number }, from: { x: number; y: number }, b: { x: number; y: number }, to: { x: number; y: number }, radius: number, endRadius = radius): Turns | null {
  const [r1, r2] = [Math.max(radius, 1e-6), Math.max(endRadius, 1e-6)];
  const heading = (v: { x: number; y: number }): number => Math.atan2(v.y, v.x);
  // an end with no way of its own (a plain node, not a card: it may be left and reached any way) is left, or reached,
  // straight towards the other end: never round some way picked at random
  const chord = { x: b.x - a.x, y: b.y - a.y };
  const free = (v: { x: number; y: number }): boolean => Math.hypot(v.x, v.y) < 1e-9;
  const [ha, hb] = [heading(free(from) ? chord : from), heading(free(to) ? chord : to)];
  const ccw = (angle: number): number => {
    const turn = ((angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    return turn > 2 * Math.PI - 1e-9 ? 0 : turn;
  };
  // the centre of a turn at a point heading `h`: on its left (turning left, +1) or its right (-1)
  const centre = (p: { x: number; y: number }, h: number, side: number, r: number) => ({ x: p.x - side * r * Math.sin(h), y: p.y + side * r * Math.cos(h) });
  let best: Turns | null = null;
  for (const s1 of [1, -1]) {
    for (const s2 of [1, -1]) {
      const [c1, c2] = [centre(a, ha, s1, r1), centre(b, hb, s2, r2)];
      const [dx, dy] = [c2.x - c1.x, c2.y - c1.y];
      const d = Math.hypot(dx, dy);
      const e = heading({ x: dx, y: dy });
      // the line touching both circles, on the side each turn takes: its heading is that from one centre to the other,
      // tilted by how far the circles reach across it
      const across = s1 * r1 - s2 * r2;
      if (d < 1e-9 ? Math.abs(across) > 1e-9 : Math.abs(across) > d) continue;
      const ht = d > 1e-9 ? e + Math.asin(across / d) : ha;
      const [arc1, arc2] = [ccw(s1 * (ht - ha)), ccw(s2 * (hb - ht))];
      // the straight line between the points where it leaves the first circle and meets the second
      const p1 = { x: c1.x + s1 * r1 * Math.sin(ht), y: c1.y - s1 * r1 * Math.cos(ht) };
      const p2 = { x: c2.x + s2 * r2 * Math.sin(ht), y: c2.y - s2 * r2 * Math.cos(ht) };
      // the line must run forwards, from the first turn to the second
      if ((p2.x - p1.x) * Math.cos(ht) + (p2.y - p1.y) * Math.sin(ht) < -1e-6) continue;
      const length = r1 * arc1 + r2 * arc2 + Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (!best || length < best.length) best = { r1, r2, ha, length, turning: arc1 + arc2, c1, s1, c2, s2, ht, arc1, arc2 };
    }
  }
  return best && best.turning <= MOST_TURNING ? best : null;
}

/** The simplest right-angled way from `a` to `b`: out of the first a stub, across, and into the second a stub. */
export function elbows(a: End, b: End, stub: number): { x: number; y: number }[] {
  const [outX, outY] = [a.x + a.sx * stub, a.y + a.sy * stub];
  const [inX, inY] = [b.x + b.sx * stub, b.y + b.sy * stub];
  // leaving across a top or a bottom, the way turns on a horizontal line; across a side, on a vertical one
  const middle = a.sx === 0 ? { x: outX, y: inY } : { x: inX, y: outY };
  return straighten([a, { x: outX, y: outY }, middle, { x: inX, y: inY }, b]);
}

/** The points of a way with the repeated ones and those in the middle of a straight run dropped. */
export function straighten(points: readonly { x: number; y: number }[]): { x: number; y: number }[] {
  const kept: { x: number; y: number }[] = [];
  for (const end of points) {
    const last = kept[kept.length - 1];
    if (last && Math.abs(last.x - end.x) < 1e-6 && Math.abs(last.y - end.y) < 1e-6) continue;
    const before = kept[kept.length - 2];
    if (before && last && ((Math.abs(before.x - last.x) < 1e-6 && Math.abs(last.x - end.x) < 1e-6) || (Math.abs(before.y - last.y) < 1e-6 && Math.abs(last.y - end.y) < 1e-6))) kept.pop();
    kept.push({ x: end.x, y: end.y });
  }
  return kept;
}

/** How much a way turns, all along it: the sum of the angles between its pieces. */
function turning(points: readonly { x: number; y: number }[]): number {
  let total = 0;
  for (let at = 1; at + 1 < points.length; at++) {
    const [ux, uy] = [points[at].x - points[at - 1].x, points[at].y - points[at - 1].y];
    const [vx, vy] = [points[at + 1].x - points[at].x, points[at + 1].y - points[at].y];
    if (Math.hypot(ux, uy) < 1e-9 || Math.hypot(vx, vy) < 1e-9) continue;
    total += Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
  }
  return total;
}

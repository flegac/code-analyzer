import * as THREE from 'three';
import type { ProjectBlock } from '../../layout/clusters/operations/project-block';
import type { GraphNode } from '../../graph/model/graph-node';
import { isAnnexBlock } from '../../graph/model/vault';
import { areaOnScreen } from './link-areas';
import { ORTHO_STUB, type Port, linkPorts } from './link-orthogonal';
import { type ScreenAxes, startsOnRow } from './link-span';
import type { GatheredWay } from './link-gathered-way';
import { type End } from './link-turns';
import { type Box, type Bundles, CARRIED_WARMTH, type Door, type Gathering, type Knot, LEAST_STEP, LEAST_TRUNK, type Leaf, type Tree, clamp, distance, junction, point, screenOf, setFlows } from './link-gather-model';
import { relaxBundles } from './link-gather-relax';
import { bundleWays } from './link-gather-ways';

/** Builds the trees the gathered links follow, and carries them over from one view to the next. */

/** Room kept between a junction and the ends of the side of a layer, and between an end and the corners of its card, in node radii. */
const EDGE_ROOM = 2;

/** Beyond this many ends in one tree, they are not joined by distance: finding the pairs costs too much. */
const MAX_JOINED = 60;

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

const portA: Port = { at: new THREE.Vector3(), x: 0, y: 0, sx: 0, sy: 0, sided: false, low: 0, high: 0 };

const portB: Port = { at: new THREE.Vector3(), x: 0, y: 0, sx: 0, sy: 0, sided: false, low: 0, high: 0 };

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

/** How far the ends of a tree may have moved, in node radii (or the reach of the trees, if more), for its shape to be taken over. */
const CARRY_REACH = 4;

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

/** A node as the screen shows it. */
function boxOnScreen(node: GraphNode, axes: ScreenAxes): Box {
  const extent = node.meshes?.cardExtent?.();
  const { x, y } = screenOf(point.set(node.x, node.y, node.z), axes);
  const [halfWidth, halfHeight] = [(extent?.width ?? 0) / 2, (extent?.height ?? 0) / 2];
  const depth = point.dot(forwardOf(axes, across));
  return { node, x, y, halfWidth, halfHeight, frame: node.meshes?.isFrame === true, depth, deep: Math.max(halfWidth, halfHeight) };
}

export const across = new THREE.Vector3();

/** The way across the screen, away from the viewer or towards: square to both its axes. */
const forwardOf = (axes: ScreenAxes, into: THREE.Vector3): THREE.Vector3 => into.crossVectors(axes.right, axes.up).normalize();

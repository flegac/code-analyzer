/** Tests take no room in the layout: they are set afterwards, in the free places of the cluster of what they use. */

import type { Point } from '../../clusters/operations/cluster-bounds';
import type { ProjectBlock } from '../../clusters/operations/project-block';
import type { CodeEdge, CodeNode } from '../../../graph/model/code-graph';
import { outerRadius, type SphereSystem } from '../../clusters/spheres/sphere-systems';
import { isUse, middles } from './place-whole';
import type { Placement } from './placement';
import { PointGrid } from './point-grid';

/** The least distance between a test and anything else, in node radii. */
const APART = 2.2;
/** How close to the surface of a bubble a test may stand, in node radii. */
const EDGE = 1.1;
const DIRECTIONS = 96;
/** How many rings, each half the least distance wider, are searched around the wanted place. */
const RINGS = 40;
/** The nearest places looked at for the one with most room, when none is free. */
const FALLBACK_TRIES = 120;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

interface Anchor {
  at: Point;
  system: SphereSystem;
  weight: number;
}

/** A system standing for the whole drawing, when the placement has none. */
function around(positions: ReadonlyMap<string, Point>): SphereSystem {
  const points = [...positions.values()];
  const count = Math.max(1, points.length);
  const center = { x: points.reduce((sum, at) => sum + at.x, 0) / count, y: points.reduce((sum, at) => sum + at.y, 0) / count, z: points.reduce((sum, at) => sum + at.z, 0) / count };
  return { id: null, center, radii: [Math.max(0, ...points.map((at) => Math.hypot(at.x - center.x, at.y - center.y, at.z - center.z)))], nodeCount: points.length };
}

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** What a bubble holds: where its own nodes stand, and the bubbles of the clusters inside it. */
interface Room {
  center: Point;
  radius: number;
  nodes: readonly Point[];
  inner: readonly { center: Point; radius: number }[];
  /** Its nodes and the tests already set in it, to find what is too close. */
  crowd: PointGrid;
}

const directions = Array.from({ length: DIRECTIONS }, (_, index): Point => {
  const y = 1 - (2 * (index + 0.5)) / DIRECTIONS;
  const ring = Math.sqrt(1 - y * y);
  return { x: ring * Math.cos(index * GOLDEN), y, z: ring * Math.sin(index * GOLDEN) };
});

/** The point of the bubble nearest `at`, the bubble keeping `margin` from its surface. */
function pulledIn(room: Room, at: Point, margin: number): Point {
  const reach = Math.max(0, room.radius - margin);
  const away = distance(at, room.center);
  if (away <= reach) return at;
  const scale = reach / away;
  return { x: room.center.x + (at.x - room.center.x) * scale, y: room.center.y + (at.y - room.center.y) * scale, z: room.center.z + (at.z - room.center.z) * scale };
}

/**
 * The free place inside the bubble nearest `target`, looked for in rings around it: clear of the nodes, of the
 * clusters inside and of the tests already set. The bubble never grows, so the clusters around it are left alone; when
 * nothing is free the place with the most room is taken.
 */
function freeSpot(room: Room, target: Point, taken: readonly Point[], unit: number): Point {
  const margin = EDGE * unit;
  const start = pulledIn(room, target, margin);
  const need = APART * unit;
  const isFree = (at: Point): boolean => !room.crowd.anyCloser(at, need) && room.inner.every((cluster) => distance(at, cluster.center) >= cluster.radius + need / 2);
  const tried: Point[] = [];
  for (let ring = 0; ring <= RINGS; ring++) {
    const radius = ring * need * 0.5;
    for (const d of ring === 0 ? [{ x: 0, y: 0, z: 0 }] : directions) {
      const at = { x: start.x + d.x * radius, y: start.y + d.y * radius, z: start.z + d.z * radius };
      if (distance(at, room.center) > room.radius - margin) continue;
      if (isFree(at)) return at;
      if (tried.length < FALLBACK_TRIES) tried.push(at);
    }
  }
  const roomAt = (at: Point): number =>
    Math.min(...room.nodes.map((node) => distance(at, node)), ...taken.map((other) => distance(at, other)), ...room.inner.map((cluster) => distance(at, cluster.center) - cluster.radius + need / 2));
  return tried.length === 0 ? start : tried.reduce((best, at) => (roomAt(at) > roomAt(best) ? at : best));
}

/**
 * Adds the tests to a placement made without them. A test goes to the cluster that holds most of what it is linked to,
 * as near those nodes as there is room; a test linked only to other tests (a helper, a test file) follows them.
 */
export function addTests(base: Placement, tests: readonly CodeNode[], edges: readonly CodeEdge[], unit: number): Placement {
  const ids = new Set(tests.map((node) => node.id));
  const linked = new Map<string, { id: string; use: boolean; weight: number }[]>();
  for (const edge of edges) {
    for (const [from, to] of [[edge.source, edge.target], [edge.target, edge.source]] as const) {
      if (!ids.has(from)) continue;
      const list = linked.get(from) ?? [];
      list.push({ id: to, use: isUse(edge.kind), weight: edge.count ?? 1 });
      linked.set(from, list);
    }
  }

  const positions = new Map(base.positions);
  const placed = new Map<string, { at: Point; system: SphereSystem }>();
  const taken = new Map<SphereSystem, Point[]>();
  const rooms = new Map<SphereSystem, Room>();
  const roomOf = (system: SphereSystem): Room => {
    const known = rooms.get(system);
    if (known) return known;
    const cluster = base.solarClusters.find((candidate) => candidate.id === system.id);
    const nodes = [...base.positions].filter(([id]) => base.systemOf(id) === system).map(([, at]) => at);
    const inner = base.solarClusters.filter((candidate) => cluster !== undefined && candidate.parent === cluster.id);
    const crowd = new PointGrid(APART * unit);
    nodes.forEach((at) => crowd.add(at));
    const room = { center: system.center, radius: cluster?.radius ?? outerRadius(system) + 1.8 * unit, nodes, inner, crowd };
    rooms.set(system, room);
    return room;
  };
  const anchorsOf = (id: string, accepts: (other: { id: string; use: boolean }) => boolean): Anchor[] =>
    (linked.get(id) ?? []).flatMap((other) => {
      if (!accepts(other)) return [];
      const own = placed.get(other.id);
      const at = own?.at ?? (ids.has(other.id) ? undefined : base.positions.get(other.id));
      const system = own?.system ?? (ids.has(other.id) ? undefined : base.systemOf(other.id));
      return at && system ? [{ at, system, weight: other.weight }] : [];
    });

  const put = (id: string, anchors: readonly Anchor[]): boolean => {
    if (anchors.length === 0) return false;
    const votes = new Map<SphereSystem, number>();
    for (const anchor of anchors) votes.set(anchor.system, (votes.get(anchor.system) ?? 0) + anchor.weight);
    const system = [...votes].sort((a, b) => b[1] - a[1])[0][0];
    const own = anchors.filter((anchor) => anchor.system === system);
    const weight = own.reduce((total, anchor) => total + anchor.weight, 0);
    const target = own.reduce((total, anchor) => ({ x: total.x + (anchor.at.x * anchor.weight) / weight, y: total.y + (anchor.at.y * anchor.weight) / weight, z: total.z + (anchor.at.z * anchor.weight) / weight }), { x: 0, y: 0, z: 0 });
    const list = taken.get(system) ?? [];
    const room = roomOf(system);
    const at = freeSpot(room, target, list, unit);
    list.push(at);
    room.crowd.add(at);
    taken.set(system, list);
    placed.set(id, { at, system });
    positions.set(id, at);
    return true;
  };

  // first what a test uses of the code, then what follows the tests placed, last the files and folders holding them
  const rounds: ((other: { id: string; use: boolean }) => boolean)[] = [
    (other) => other.use && !ids.has(other.id),
    (other) => other.use,
    (other) => !ids.has(other.id) || placed.has(other.id),
    () => true,
  ];
  for (const accepts of rounds) {
    for (const test of tests) if (!placed.has(test.id)) put(test.id, anchorsOf(test.id, accepts));
  }
  const fallback = base.systems[0] ?? around(base.positions);
  for (const test of tests) {
    if (!placed.has(test.id)) put(test.id, [{ at: { x: fallback.center.x, y: fallback.center.y + 1, z: fallback.center.z }, system: fallback, weight: 1 }]);
  }

  const testPositions = new Map([...placed].map(([id, { at }]) => [id, at] as const));
  const centres = middles(testPositions);
  return {
    ...base,
    positions,
    systemOf: (id) => placed.get(id)?.system ?? base.systemOf(id),
    blockOf: (id) => {
      if (placed.has(id)) return blockAt(base.blocks, positions.get(id));
      const known = base.blockOf(id);
      return known !== undefined ? known : blockAt(base.blocks, centres.get(id));
    },
    // a folder holding tests only is drawn at their middle
    positionOf: (id, closed = false) =>
      placed.has(id) || ids.has(id)
        ? closed
          ? (centres.get(id) ?? positions.get(id))
          : (positions.get(id) ?? centres.get(id))
        : (base.positionOf(id, closed) ?? centres.get(id)),
  };
}

/** The block whose frame holds `at`. */
function blockAt(blocks: readonly ProjectBlock[], at: Point | undefined): string | undefined {
  if (!at) return undefined;
  return blocks.find(({ center, width, height }) => Math.abs(at.x - center.x) <= width / 2 && Math.abs(at.y - center.y) <= height / 2)?.id;
}

/** Tests take no room in the layout: they are set afterwards, on the outside of the cluster of what they use. */

import type { Point } from '../cluster/cluster-bounds';
import type { CodeEdge, CodeNode } from '../graph/code-graph';
import { outerRadius, type SphereSystem } from '../projects/sphere-systems';
import { isUse, middles } from './place-whole';
import type { Placement } from './placement';

/** How far outside the outermost sphere of a cluster a test stands, in node radii. */
export const TEST_SHELL = 2.4;
/** The least distance between two tests of a cluster, in node radii. */
const APART = 2.2;
const TRIES = 80;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

interface Anchor {
  at: Point;
  system: SphereSystem;
  weight: number;
}

const unit3 = (v: Point): Point => {
  const length = Math.hypot(v.x, v.y, v.z);
  return length < 1e-9 ? { x: 0, y: 1, z: 0 } : { x: v.x / length, y: v.y / length, z: v.z / length };
};

/** A system standing for the whole drawing, when the placement has none. */
function around(positions: ReadonlyMap<string, Point>): SphereSystem {
  const points = [...positions.values()];
  const count = Math.max(1, points.length);
  const center = { x: points.reduce((sum, at) => sum + at.x, 0) / count, y: points.reduce((sum, at) => sum + at.y, 0) / count, z: points.reduce((sum, at) => sum + at.z, 0) / count };
  return { id: null, center, radii: [Math.max(0, ...points.map((at) => Math.hypot(at.x - center.x, at.y - center.y, at.z - center.z)))], nodeCount: points.length };
}

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** The place on the shell of `system` nearest the wanted direction that is clear of the tests already there. */
function clearSpot(system: SphereSystem, wanted: Point, taken: readonly Point[], unit: number): Point {
  const radius = outerRadius(system) + TEST_SHELL * unit;
  let best = { at: system.center, room: -1 };
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const turn = attempt * GOLDEN;
    const spread = 0.12 * Math.sqrt(attempt);
    const direction = unit3({ x: wanted.x + spread * Math.cos(turn), y: wanted.y + spread * Math.sin(turn), z: wanted.z + spread * Math.cos(1.7 * turn) });
    const at = { x: system.center.x + direction.x * radius, y: system.center.y + direction.y * radius, z: system.center.z + direction.z * radius };
    const room = Math.min(Infinity, ...taken.map((other) => distance(at, other)));
    if (room >= APART * unit) return at;
    if (room > best.room) best = { at, room };
  }
  return best.at;
}

/**
 * Adds the tests to a placement made without them. A test goes to the cluster that holds most of what it is linked to,
 * on the side of those nodes; a test linked only to other tests (a helper, a test file) follows them.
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
    const sum = own.reduce((total, anchor) => ({ x: total.x + anchor.at.x - system.center.x, y: total.y + anchor.at.y - system.center.y, z: total.z + anchor.at.z - system.center.z }), { x: 0, y: 0, z: 0 });
    const list = taken.get(system) ?? [];
    const at = clearSpot(system, unit3(sum), list, unit);
    list.push(at);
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

  const reach = new Map<string | null, number>();
  for (const [system, spots] of taken) reach.set(system.id, Math.max(...spots.map((at) => distance(at, system.center))) + 1.5 * unit);
  const testPositions = new Map([...placed].map(([id, { at }]) => [id, at] as const));
  const centres = middles(testPositions);
  return {
    ...base,
    solarClusters: base.solarClusters.map((cluster) => (reach.has(cluster.id) && reach.get(cluster.id)! > cluster.radius ? { ...cluster, radius: reach.get(cluster.id)! } : cluster)),
    positions,
    systemOf: (id) => placed.get(id)?.system ?? base.systemOf(id),
    positionOf: (id, closed = false) => (placed.has(id) || ids.has(id) ? (closed ? (centres.get(id) ?? positions.get(id)) : (positions.get(id) ?? centres.get(id))) : base.positionOf(id, closed)),
  };
}

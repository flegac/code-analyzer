import * as THREE from 'three';

import type { Point } from '../../layout/clusters/operations/point';
import type { ClusterLink } from '../../layout/clusters/operations/cluster-links';
import { pairKey } from '../../layout/clusters/operations/cluster-links';
import { pairWeights } from '../../layout/clusters/operations/link-direction';
import { problemColor } from '../../analysis/operations/problem-color';

import { alongSide } from '../nodes/card-border';
import { logPosition } from '../labels/label-size';

/** The sphere of a cluster: all an arrow needs of it. */
export interface Ball {
  center: Point;
  radius: number;
  /** For a rectangle (a project block) rather than a sphere: its half sides; arrows then end on its border. */
  half?: { x: number; y: number };
}

/** How far from the middle of a ball its surface is, going the way of the unit vector (`x`, `y`, `z`). */
export function reach(ball: Ball, x: number, y: number): number {
  if (!ball.half) return ball.radius;
  return Math.min(Math.abs(x) < 1e-9 ? Infinity : ball.half.x / Math.abs(x), Math.abs(y) < 1e-9 ? Infinity : ball.half.y / Math.abs(y));
}

/** Where an arrow going the way (`x`, `y`) meets the ball: on a side of a rectangle, clear of its corners. */
export function borderPoint(ball: Ball, x: number, y: number, into: { x: number; y: number }): void {
  if (!ball.half) {
    into.x = x * ball.radius;
    into.y = y * ball.radius;
    return;
  }
  const distance = reach(ball, x, y);
  const [px, py] = [x * distance, y * distance];
  if (Math.abs(px) >= Math.abs(py)) {
    into.x = (Math.sign(px) || 1) * ball.half.x;
    into.y = alongSide(py, 0, ball.half.y);
  } else {
    into.x = alongSide(px, 0, ball.half.x);
    into.y = (Math.sign(py) || 1) * ball.half.y;
  }
}

/**
 * Where the line between two balls starts and stops: on their borders, so that a head stands at each end of it. Balls
 * that nearly touch give up a little of their radius, those that reach into each other much of it, for the ends to stay
 * apart and in order.
 */
export function linkEnds(from: Ball, to: Ball): { from: Point; to: Point } {
  const [dx, dy, dz] = [to.center.x - from.center.x, to.center.y - from.center.y, to.center.z - from.center.z];
  const length = Math.hypot(dx, dy, dz);
  if (length < 1e-6) return { from: from.center, to: to.center };
  const [x, y, z] = [dx / length, dy / length, dz / length];
  const end = (ball: Ball, way: 1 | -1, share: number): Point => {
    const edge = { x: 0, y: 0 };
    borderPoint(ball, way * x, way * y, edge);
    return { x: ball.center.x + edge.x * share, y: ball.center.y + edge.y * share, z: ball.center.z + (ball.half ? 0 : way * z * ball.radius * share) };
  };
  const taken = reach(from, x, y) + reach(to, x, y);
  const share = Math.min(1, (length * (taken < length ? MAX_TAKEN_APART : MAX_TAKEN_MET)) / Math.max(taken, 1e-9));
  return { from: end(from, 1, share), to: end(to, -1, share) };
}

/** A link that belongs to a cluster of its own: its thickness is told from the others of that cluster. */
type Scoped = ClusterLink & { scope?: string };

/**
 * The most of the way between two middles that lies inside their balls, apart from each other (the rest leaves the arrow
 * something to be drawn in) or reaching into each other; and the most of a line one head takes.
 */
const MAX_TAKEN_APART = 0.92;
const MAX_TAKEN_MET = 0.6;
const MAX_HEAD_SHARE = 0.35;
const MIN_RADIUS = 0.02;
const MAX_RADIUS = 0.07;
const IDLE_COLOR = '#8fb0ff';
const CHECKED_COLOR = '#ff9f43';
const IDLE_OPACITY = 0.5;
const CHECKED_OPACITY = 0.9;
const TINT_OPACITY = 0.85;
/** Around the cluster looked at: the ways it uses the others, and the ways they use it. */
export const USES_COLOR = '#ff9f43';
export const USED_BY_COLOR = '#4dd0e1';
const UP = new THREE.Vector3(0, 1, 0);

interface Item {
  body: THREE.Mesh;
  /** An arrow towards `from`, towards `to`. */
  heads: [THREE.Mesh, THREE.Mesh];
}

/**
 * One link between two clusters, from the border of one to the border of the other, as thick
 * as the links it stands for are many, with an arrow at the end of each way it is used. With `bySize`, the arrows are
 * as thick as the clusters they join are big (clusters of every level at once), and each `scope` has a range of its own.
 */
export class ClusterLinkMeshes {
  readonly group = new THREE.Group();

  private readonly body = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
  private readonly head = new THREE.ConeGeometry(1, 1, 12);
  private readonly idle = material(IDLE_COLOR, IDLE_OPACITY);
  private readonly active = material(CHECKED_COLOR, CHECKED_OPACITY);
  private readonly items = new Map<string, Item>();
  private readonly tints = new Map<string, THREE.MeshBasicMaterial>();

  constructor(private readonly bySize = false) {}

  /** With `byDirection`, each way of a link is coloured by how much of the traffic goes that way: green for the major one, red for the other. */
  update(links: readonly Scoped[], bounds: ReadonlyMap<string, Ball>, checked: ReadonlySet<string>, byDirection = false, focus: string | null = null): void {
    const wanted = new Set<string>();
    const median = medianRadius(bounds);
    const ranges = new Map<string | undefined, { low: number; high: number }>();
    for (const link of links) {
      const weight = link.forward + link.backward;
      const known = ranges.get(link.scope);
      ranges.set(link.scope, known ? { low: Math.min(known.low, weight), high: Math.max(known.high, weight) } : { low: weight, high: weight });
    }

    for (const link of links) {
      const from = bounds.get(link.from);
      const to = bounds.get(link.to);
      if (!from || !to) continue;
      const key = pairKey(link.from, link.to);
      wanted.add(key);
      const item = this.items.get(key) ?? this.create(key);
      const unit = this.bySize ? (from.radius + to.radius) / 2 : median;
      const highlighted = checked.has(link.from) && checked.has(link.to);
      const ways = byDirection && !link.plain ? pairWeights(link.forward, link.backward) : null;
      this.place(item, link, from, to, unit, highlighted, ranges.get(link.scope)!, ways, focus);
    }

    for (const [key, item] of this.items) {
      if (wanted.has(key)) continue;
      this.group.remove(item.body, ...item.heads);
      this.items.delete(key);
    }
  }

  clear(): void {
    this.update([], new Map(), new Set());
  }

  dispose(): void {
    this.clear();
    this.body.dispose();
    this.head.dispose();
    this.idle.dispose();
    this.active.dispose();
    for (const tint of this.tints.values()) tint.dispose();
  }

  private place(item: Item, link: ClusterLink, from: Ball, to: Ball, unit: number, highlighted: boolean, range: { low: number; high: number }, ways: { forward: number; backward: number } | null, focus: string | null): void {
    const start = new THREE.Vector3(from.center.x, from.center.y, from.center.z);
    const end = new THREE.Vector3(to.center.x, to.center.y, to.center.z);
    const { from: tail, to: tip } = linkEnds(from, to);
    start.set(tail.x, tail.y, tail.z);
    end.set(tip.x, tip.y, tip.z);
    const along = new THREE.Vector3().subVectors(end, start);
    const length = along.length();
    const visible = length > 1e-6;
    const direction = visible ? along.clone().divideScalar(length) : UP.clone();
    // thick as the uses are many, between the weakest arrow drawn and the strongest: the thickness tells the size
    const radius = (MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * logPosition(link.forward + link.backward, range.low, range.high)) * unit;
    const material = highlighted ? this.active : this.idle;
    const turned = new THREE.Quaternion().setFromUnitVectors(UP, direction);

    // a head at each end used, the two never meeting; the line stops where a head starts
    const size = Math.min(radius * 7, length * MAX_HEAD_SHARE);
    const before = link.backward > 0 ? size : 0;
    const shaft = length - before - (link.forward > 0 ? size : 0);
    item.body.visible = visible;
    item.body.material = ways ? this.tint(majorWeight(link, ways)) : material;
    item.body.position.copy(start).addScaledVector(direction, before + shaft / 2);
    item.body.quaternion.copy(turned);
    item.body.scale.set(radius, shaft, radius);

    const arrows: [THREE.Mesh, boolean, THREE.Vector3, THREE.Vector3, string, number | null][] = [
      [item.heads[1], link.forward > 0, direction, end, link.from, ways?.forward ?? null],
      [item.heads[0], link.backward > 0, direction.clone().negate(), start, link.to, ways?.backward ?? null],
    ];
    for (const [head, used, pointing, point, user, weight] of arrows) {
      head.visible = visible && used;
      if (!head.visible) continue;
      head.material = focus !== null ? this.flat(user === focus ? USES_COLOR : USED_BY_COLOR) : weight === null ? material : this.tint(weight);
      head.position.copy(point).addScaledVector(pointing, -size / 2);
      head.quaternion.setFromUnitVectors(UP, pointing);
      head.scale.set(Math.min(radius * 3, size * 0.45), size, Math.min(radius * 3, size * 0.45));
    }
  }

  private tint(weight: number): THREE.MeshBasicMaterial {
    return this.flat(problemColor(weight));
  }

  private flat(color: string): THREE.MeshBasicMaterial {
    return this.tints.get(color) ?? this.tints.set(color, material(color, TINT_OPACITY)).get(color)!;
  }

  private create(key: string): Item {
    const item: Item = {
      body: new THREE.Mesh(this.body, this.idle),
      heads: [new THREE.Mesh(this.head, this.idle), new THREE.Mesh(this.head, this.idle)],
    };
    for (const mesh of [item.body, ...item.heads]) {
      mesh.renderOrder = -1;
      this.group.add(mesh);
    }
    this.items.set(key, item);
    return item;
  }
}

/** The weight of the way a link is mostly used. */
function majorWeight(link: ClusterLink, ways: { forward: number; backward: number }): number {
  return Math.min(...[link.forward > 0 ? ways.forward : 1, link.backward > 0 ? ways.backward : 1]);
}

function material(color: string, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
}

function medianRadius(bounds: ReadonlyMap<string, Ball>): number {
  const radii = [...bounds.values()].map((cluster) => cluster.radius).sort((a, b) => a - b);
  return radii.length === 0 ? 1 : radii[Math.floor(radii.length / 2)];
}

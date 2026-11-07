import * as THREE from 'three';

import type { Point } from '../cluster/cluster-bounds';
import type { ClusterLink } from '../cluster/cluster-links';
import { pairKey } from '../cluster/cluster-links';
import { pairWeights } from '../cluster/link-direction';
import { problemColor } from '../problems/problem-color';

import type { LinkEnds } from './batched-links';
import { BatchedParticles } from './batched-particles';
import { logPosition } from './label-size';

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

/** A link that belongs to a cluster of its own: its thickness is told from the others of that cluster. */
type Scoped = ClusterLink & { scope?: string };

const MIN_RADIUS = 0.02;
const MAX_RADIUS = 0.07;
const IDLE_COLOR = '#8fb0ff';
const CHECKED_COLOR = '#ff9f43';
const IDLE_OPACITY = 0.5;
const CHECKED_OPACITY = 0.9;
const TINT_OPACITY = 0.85;
const UP = new THREE.Vector3(0, 1, 0);

interface Item {
  body: THREE.Mesh;
  /** An arrow towards `from`, towards `to`. */
  heads: [THREE.Mesh, THREE.Mesh];
}

/**
 * One link between two clusters, from the middle of one to the middle of the other (under their labels), as thick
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
  private readonly particles = new BatchedParticles();
  private particleKey = '';

  constructor(private readonly bySize = false) {
    this.group.add(this.particles.object);
  }

  /** Moves the dots that show which way the links are used. */
  advance(now: number): void {
    this.particles.update(now);
  }

  /** With `byDirection`, each way of a link is coloured by how much of the traffic goes that way: green for the major one, red for the other. */
  update(links: readonly Scoped[], bounds: ReadonlyMap<string, Ball>, checked: ReadonlySet<string>, dotsPerLink = 0, byDirection = false): void {
    const wanted = new Set<string>();
    const ends: LinkEnds[] = [];
    const keys: string[] = [];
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
      this.place(item, link, from, to, unit, highlighted, ranges.get(link.scope)!, ways);
      const color = highlighted ? CHECKED_COLOR : IDLE_COLOR;
      const forwardColor = ways ? problemColor(ways.forward) : color;
      const backwardColor = ways ? problemColor(ways.backward) : color;
      const along = new THREE.Vector3(to.center.x - from.center.x, to.center.y - from.center.y, to.center.z - from.center.z).normalize();
      const fromReach = reach(from, along.x, along.y);
      const toReach = reach(to, along.x, along.y);
      if (link.forward > 0) ends.push({ source: from.center, target: to.center, color: forwardColor, sourceRadius: fromReach, targetRadius: toReach });
      if (link.backward > 0) ends.push({ source: to.center, target: from.center, color: backwardColor, sourceRadius: toReach, targetRadius: fromReach });
      keys.push(`${key}${link.forward > 0 ? '>' : ''}${link.backward > 0 ? '<' : ''}${forwardColor}${backwardColor}`);
    }

    const signature = `${dotsPerLink}|${keys.join()}`;
    if (signature !== this.particleKey) {
      this.particleKey = signature;
      this.particles.set(ends, dotsPerLink);
    } else this.particles.retarget(ends);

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
    this.particles.dispose();
    this.idle.dispose();
    this.active.dispose();
    for (const tint of this.tints.values()) tint.dispose();
  }

  private place(item: Item, link: ClusterLink, from: Ball, to: Ball, unit: number, highlighted: boolean, range: { low: number; high: number }, ways: { forward: number; backward: number } | null): void {
    const start = new THREE.Vector3(from.center.x, from.center.y, from.center.z);
    const end = new THREE.Vector3(to.center.x, to.center.y, to.center.z);
    const along = new THREE.Vector3().subVectors(end, start);
    // between rectangles the line runs from border to border, not through them
    if (from.half && to.half && along.lengthSq() > 1e-12) {
      const unit = along.clone().normalize();
      start.addScaledVector(unit, reach(from, unit.x, unit.y));
      end.addScaledVector(unit, -reach(to, unit.x, unit.y));
      along.subVectors(end, start);
    }
    const length = along.length();
    const visible = length > 1e-6;
    const direction = visible ? along.clone().divideScalar(length) : UP.clone();
    // thick as the uses are many, between the weakest arrow drawn and the strongest: the thickness tells the size
    const radius = (MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * logPosition(link.forward + link.backward, range.low, range.high)) * unit;
    const material = highlighted ? this.active : this.idle;
    const turned = new THREE.Quaternion().setFromUnitVectors(UP, direction);

    item.body.visible = visible;
    item.body.material = ways ? this.tint(majorWeight(link, ways)) : material;
    item.body.position.copy(start).addScaledVector(direction, length / 2);
    item.body.quaternion.copy(turned);
    item.body.scale.set(radius, length, radius);

    const arrows: [THREE.Mesh, boolean, THREE.Vector3, Ball, number | null][] = [
      [item.heads[1], link.forward > 0, direction, to, ways?.forward ?? null],
      [item.heads[0], link.backward > 0, direction.clone().negate(), from, ways?.backward ?? null],
    ];
    for (const [head, used, pointing, target, weight] of arrows) {
      head.visible = visible && used;
      if (!head.visible) continue;
      const size = radius * 7;
      const tip = new THREE.Vector3(target.center.x, target.center.y, target.center.z).addScaledVector(pointing, -reach(target, pointing.x, pointing.y));
      head.material = weight === null ? material : this.tint(weight);
      head.position.copy(tip).addScaledVector(pointing, -size / 2);
      head.quaternion.setFromUnitVectors(UP, pointing);
      head.scale.set(radius * 3, size, radius * 3);
    }
  }

  private tint(weight: number): THREE.MeshBasicMaterial {
    const color = problemColor(weight);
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

import * as THREE from 'three';

import type { ClusterBounds } from '../cluster/cluster-bounds';
import type { ClusterLink } from '../cluster/cluster-links';
import { pairKey } from '../cluster/cluster-links';

import { logPosition } from './label-size';

const MIN_RADIUS = 0.02;
const MAX_RADIUS = 0.07;
const IDLE_COLOR = '#8fb0ff';
const CHECKED_COLOR = '#ff9f43';
const IDLE_OPACITY = 0.5;
const CHECKED_OPACITY = 0.9;
const UP = new THREE.Vector3(0, 1, 0);

interface Item {
  body: THREE.Mesh;
  /** An arrow towards `from`, towards `to`. */
  heads: [THREE.Mesh, THREE.Mesh];
}

/**
 * One link between two clusters, from the middle of one to the middle of the other (under their labels), as thick
 * as the links it stands for are many, with an arrow at the end of each way it is used.
 */
export class ClusterLinkMeshes {
  readonly group = new THREE.Group();

  private readonly body = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
  private readonly head = new THREE.ConeGeometry(1, 1, 12);
  private readonly idle = material(IDLE_COLOR, IDLE_OPACITY);
  private readonly active = material(CHECKED_COLOR, CHECKED_OPACITY);
  private readonly items = new Map<string, Item>();

  update(links: readonly ClusterLink[], bounds: ReadonlyMap<string, ClusterBounds>, checked: ReadonlySet<string>): void {
    const wanted = new Set<string>();
    const unit = medianRadius(bounds);
    const weights = links.map((link) => link.forward + link.backward);
    const range = { low: Math.min(...weights), high: Math.max(...weights) };

    for (const link of links) {
      const from = bounds.get(link.from);
      const to = bounds.get(link.to);
      if (!from || !to) continue;
      const key = pairKey(link.from, link.to);
      wanted.add(key);
      const item = this.items.get(key) ?? this.create(key);
      this.place(item, link, from, to, unit, checked.has(link.from) && checked.has(link.to), range);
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
  }

  private place(item: Item, link: ClusterLink, from: ClusterBounds, to: ClusterBounds, unit: number, highlighted: boolean, range: { low: number; high: number }): void {
    const start = new THREE.Vector3(from.center.x, from.center.y, from.center.z);
    const end = new THREE.Vector3(to.center.x, to.center.y, to.center.z);
    const along = new THREE.Vector3().subVectors(end, start);
    const length = along.length();
    const visible = length > 1e-6;
    const direction = visible ? along.clone().divideScalar(length) : UP.clone();
    // thick as the uses are many, between the weakest arrow drawn and the strongest: the thickness tells the size
    const radius = (MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * logPosition(link.forward + link.backward, range.low, range.high)) * unit;
    const material = highlighted ? this.active : this.idle;
    const turned = new THREE.Quaternion().setFromUnitVectors(UP, direction);

    item.body.visible = visible;
    item.body.material = material;
    item.body.position.copy(start).addScaledVector(direction, length / 2);
    item.body.quaternion.copy(turned);
    item.body.scale.set(radius, length, radius);

    const arrows: [THREE.Mesh, boolean, THREE.Vector3, ClusterBounds][] = [
      [item.heads[1], link.forward > 0, direction, to],
      [item.heads[0], link.backward > 0, direction.clone().negate(), from],
    ];
    for (const [head, used, pointing, target] of arrows) {
      head.visible = visible && used;
      if (!head.visible) continue;
      const size = radius * 7;
      const tip = new THREE.Vector3(target.center.x, target.center.y, target.center.z).addScaledVector(pointing, -target.radius);
      head.material = material;
      head.position.copy(tip).addScaledVector(pointing, -size / 2);
      head.quaternion.setFromUnitVectors(UP, pointing);
      head.scale.set(radius * 3, size, radius * 3);
    }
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

function material(color: string, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
}

function medianRadius(bounds: ReadonlyMap<string, ClusterBounds>): number {
  const radii = [...bounds.values()].map((cluster) => cluster.radius).sort((a, b) => a - b);
  return radii.length === 0 ? 1 : radii[Math.floor(radii.length / 2)];
}

import * as THREE from 'three';

import type { ClusterBounds } from '../cluster/cluster-bounds';

const IDLE_OPACITY = 0.1;
const SELECTED_OPACITY = 0.28;

/** Translucent spheres around the clusters: one mesh per cluster, moved and scaled to its bounds. */
export class ClusterShells {
  readonly group = new THREE.Group();

  private readonly geometry = new THREE.SphereGeometry(1, 32, 16);
  private readonly meshes = new Map<string, THREE.Mesh>();
  private readonly raycaster = new THREE.Raycaster();

  update(bounds: readonly ClusterBounds[], colors: ReadonlyMap<unknown, string>, selected: string | null): void {
    const alive = new Set(bounds.map((cluster) => cluster.key));
    for (const [key, mesh] of this.meshes) {
      if (alive.has(key)) continue;
      this.group.remove(mesh);
      (mesh.material as THREE.Material).dispose();
      this.meshes.delete(key);
    }

    for (const cluster of bounds) {
      const mesh = this.meshes.get(cluster.key) ?? this.create(cluster.key);
      mesh.position.set(cluster.center.x, cluster.center.y, cluster.center.z);
      mesh.scale.setScalar(cluster.radius);
      const material = mesh.material as THREE.MeshBasicMaterial;
      material.color.set(colors.get(cluster.group) ?? '#cccccc');
      material.opacity = cluster.key === selected ? SELECTED_OPACITY : IDLE_OPACITY;
    }
  }

  /** The clusters whose sphere the ray goes through. */
  hits(origin: THREE.Vector3, direction: THREE.Vector3): string[] {
    this.raycaster.set(origin, direction);
    const found = this.raycaster.intersectObjects([...this.meshes.values()], false);
    return found.map((hit) => this.keyOf(hit.object)).filter((key): key is string => key !== undefined);
  }

  clear(): void {
    this.update([], new Map(), null);
  }

  dispose(): void {
    this.clear();
    this.geometry.dispose();
  }

  private create(key: string): THREE.Mesh {
    const material = new THREE.MeshBasicMaterial({ transparent: true, opacity: IDLE_OPACITY, depthWrite: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(this.geometry, material);
    mesh.renderOrder = -1;
    this.meshes.set(key, mesh);
    this.group.add(mesh);
    return mesh;
  }

  private keyOf(object: THREE.Object3D): string | undefined {
    for (const [key, mesh] of this.meshes) if (mesh === object) return key;
    return undefined;
  }
}

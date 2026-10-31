import { Injectable, inject, signal } from '@angular/core';
import * as THREE from 'three';

import { type ClusterBounds, clusterBounds, clusterLabel, smallestHit } from '../core/cluster/cluster-bounds';
import { groupColors } from '../core/cluster/group-colors';
import { systemLookup } from '../core/projects/sphere-systems';
import { ClusterShells } from '../core/render/cluster-shells';
import { CameraService } from './camera.service';
import { GraphService } from './graph.service';
import { PhysicsService } from './physics.service';

/** Seen from this many radii away, a selected cluster fills the view. */
const APPROACH_RADII = 3;
const LIST_REFRESH_MS = 250;

export interface ClusterEntry {
  key: string;
  label: string;
  size: number;
}

/**
 * The clusters as things of the scene: drawn as spheres around their nodes (when asked), they can be
 * picked with the pointer or from a list. The camera then follows the selected cluster, so that rotating
 * goes around it, inside the sphere of the layout for instance.
 */
@Injectable({ providedIn: 'root' })
export class ClusterShellService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly camera = inject(CameraService);

  /** The clusters in the scene, biggest first; refreshed a few times a second. */
  readonly clusters = signal<readonly ClusterEntry[]>([]);
  readonly selected = signal<string | null>(null);

  private shells: ClusterShells | null = null;
  private bounds: readonly ClusterBounds[] = [];
  private listSignature = '';

  /** Adds the shells to the scene and starts following them; returns a function undoing it. */
  start(): () => void {
    const shells = new ClusterShells();
    this.shells = shells;
    const graph = this.graphs.graph;
    graph.scene().add(shells.group);

    let frame = requestAnimationFrame(function loop() {
      tick();
      frame = requestAnimationFrame(loop);
    });
    const tick = () => this.tick(shells);
    const listTimer = setInterval(() => this.publish(), LIST_REFRESH_MS);

    return () => {
      cancelAnimationFrame(frame);
      clearInterval(listTimer);
      graph.scene().remove(shells.group);
      shells.dispose();
      this.shells = null;
      this.bounds = [];
      this.selected.set(null);
    };
  }

  select(key: string): void {
    const cluster = this.bounds.find((candidate) => candidate.key === key);
    if (!cluster) return;
    this.selected.set(key);
    this.camera.approach(cluster.center, cluster.radius * APPROACH_RADII);
  }

  /** Drops the selection; the camera stays where it is. */
  clear(): void {
    this.selected.set(null);
  }

  /** Back to the whole graph. */
  showAll(): void {
    this.selected.set(null);
    this.camera.zoomToFit();
  }

  /** Selects the cluster under a click at `pointer` (in normalised device coordinates); true when there is one. */
  pick(pointer: { x: number; y: number }): boolean {
    const shells = this.shells;
    if (!shells) return false;
    const camera = this.graphs.graph.camera();
    const origin = new THREE.Vector3();
    camera.getWorldPosition(origin);
    const direction = new THREE.Vector3(pointer.x, pointer.y, 0.5).unproject(camera).sub(origin).normalize();

    const hit = new Set(shells.hits(origin, direction));
    const cluster = smallestHit(this.bounds.filter((candidate) => hit.has(candidate.key)));
    if (cluster) this.select(cluster.key);
    return cluster !== null;
  }

  private tick(shells: ClusterShells): void {
    const { showClusters, showClusterNames, clusterMinSize } = this.physics.config();
    if (!this.graphs.ready() || !(showClusters || showClusterNames)) {
      if (this.bounds.length > 0) {
        this.bounds = [];
        shells.clear();
      }
      return;
    }

    const nodes = this.graphs.nodes();
    this.bounds = clusterBounds(nodes, { minSize: clusterMinSize, spheresOf: systemLookup(this.physics.sphereSystems()) });
    const camera = this.graphs.graph.camera() as THREE.PerspectiveCamera;
    const viewHeight = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    shells.update(this.bounds, groupColors(nodes.map((node) => node.read('group'))), this.selected(), {
      spheres: showClusters,
      names: showClusterNames,
      viewHeight,
    });

    const selected = this.bounds.find((cluster) => cluster.key === this.selected());
    if (selected) this.camera.follow(selected.center);
    else if (this.selected() !== null) this.selected.set(null);
  }

  private publish(): void {
    const entries = [...this.bounds]
      .sort((a, b) => b.size - a.size)
      .map((cluster): ClusterEntry => ({ key: cluster.key, label: clusterLabel(cluster), size: cluster.size }));
    const signature = entries.map((entry) => `${entry.key}:${entry.size}`).join('|');
    if (signature === this.listSignature) return;
    this.listSignature = signature;
    this.clusters.set(entries);
  }
}

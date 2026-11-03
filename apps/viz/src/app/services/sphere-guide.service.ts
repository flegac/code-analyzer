import { Injectable, effect, inject, untracked } from '@angular/core';
import * as THREE from 'three';

import { systemLabel } from '../core/projects/sphere-systems';
import { ClusterShellService } from './cluster-shell.service';
import { SphereGuides } from '../core/render/sphere-guides';
import { GraphService } from './graph.service';
import { PhysicsService } from './physics.service';

/** Draws the spheres of the spherical layout in the scene, so it is visible which one each node sits on. */
@Injectable({ providedIn: 'root' })
export class SphereGuideService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly shells = inject(ClusterShellService);
  private guides: SphereGuides | null = null;

  constructor() {
    effect(() => {
      this.physics.sphereSystems();
      this.physics.solarClusters();
      this.physics.config();
      this.shells.clusterNames();
      untracked(() => this.draw());
    });
  }

  /** Adds the guides to the scene; returns a function removing them. */
  start(): () => void {
    const guides = new SphereGuides();
    this.guides = guides;
    this.graphs.graph.scene().add(guides.group);
    this.draw();

    return () => {
      this.graphs.graph.scene().remove(guides.group);
      guides.clear();
      this.guides = null;
    };
  }

  /** Several sub-projects: each one is named over its spheres. */
  private draw(): void {
    const camera = this.graphs.ready() ? (this.graphs.graph.camera() as THREE.PerspectiveCamera) : null;
    if (camera) this.guides?.scaleNames(2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    const systems = this.physics.sphereSystems();
    const names = this.shells.clusterNames();
    const visible = this.physics.config().constraints.showSpheres;
    // the clusters carry their own names when they are written over them
    const kind = this.physics.systemsKind();
    const named = systems.length > 1 && kind !== 'hierarchy' && !(kind === 'cluster' && this.physics.config().showClusterNames);
    const shells = visible ? this.physics.solarClusters().filter((cluster) => !cluster.id.startsWith('\u0000')).map((cluster) => ({ center: cluster.center, radius: cluster.radius, depth: cluster.depth })) : [];
    this.guides?.show(visible ? systems.map((system) => ({ center: system.center, radii: system.radii, name: named ? (names.get(system.id ?? '') ?? systemLabel(system.id)) : undefined })) : [], shells);
  }
}

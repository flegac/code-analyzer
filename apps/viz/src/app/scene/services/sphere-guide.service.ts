import { Injectable, effect, inject, untracked } from '@angular/core';
import * as THREE from 'three';

import { systemLabel } from '../../layout/clusters/spheres/sphere-systems';
import { ClusterMeasureService } from '../../layout/clusters/services/cluster-measure.service';
import { SphereGuides } from '../clusters/sphere-guides';
import { GraphService } from '../../graph/services/graph.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';

/** Names the sub-projects over their systems of spheres in the scene. */
@Injectable({ providedIn: 'root' })
export class SphereGuideService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly measure = inject(ClusterMeasureService);
  private guides: SphereGuides | null = null;

  constructor() {
    effect(() => {
      this.physics.sphereSystems();
      this.physics.solarClusters();
      this.physics.blocks();
      this.physics.config();
      this.measure.clusterNames();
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
    const names = this.measure.clusterNames();
    // the clusters carry their own names when they are written over them
    const kind = this.physics.systemsKind();
    // the frames of the blocks already name the sub-projects
    const named = this.physics.blocks().length === 0 && systems.length > 1 && kind !== 'hierarchy' && !(kind === 'cluster' && this.physics.config().showClusterNames);
    this.guides?.show(systems.map((system) => ({ center: system.center, radii: system.radii, name: named ? (names.get(system.id ?? '') ?? systemLabel(system.id)) : undefined })));
  }
}

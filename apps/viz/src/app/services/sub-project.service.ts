import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';

import { type SphereSystem, outerRadius } from '../core/projects/sphere-systems';
import { CameraService } from './camera.service';
import { ClusterShellService } from './cluster-shell.service';
import { PhysicsService } from './physics.service';

/** Seen from this many outer radii away, a sub-project fills the view. */
const APPROACH_RADII = 2.6;
const SHARED_LABEL = 'shared';

export interface SubProject {
  /** Position among the sub-projects, to move to the next or the previous one. */
  index: number;
  label: string;
  nodeCount: number;
  system: SphereSystem;
}

/**
 * The sub-projects of a code base (a crate and a web app in one repository...) as places of the scene, each with
 * spheres of its own: the camera moves from one to the next, and turns around the one it is at.
 */
@Injectable({ providedIn: 'root' })
export class SubProjectService {
  private readonly physics = inject(PhysicsService);
  private readonly camera = inject(CameraService);
  private readonly clusterShells = inject(ClusterShellService);

  /** Empty unless the spheres are laid out side by side. */
  readonly projects = computed<SubProject[]>(() => {
    const systems = this.physics.sphereSystems();
    if (systems.length < 2) return [];
    return systems.map((system, index) => ({ index, label: system.id ?? SHARED_LABEL, nodeCount: system.nodeCount, system }));
  });

  /** The sub-project the camera was sent to, null for the whole graph. */
  readonly current = signal<number | null>(null);

  constructor() {
    effect(() => {
      this.projects();
      untracked(() => this.current.set(null));
    });
  }

  focus(index: number): void {
    const project = this.projects()[index];
    if (!project) return;
    this.clusterShells.clear();
    this.current.set(index);
    this.camera.approach(project.system.center, outerRadius(project.system) * APPROACH_RADII);
  }

  /** The next sub-project (the previous one for a negative step), starting from the first or the last. */
  step(direction: 1 | -1): void {
    const count = this.projects().length;
    if (count === 0) return;
    const current = this.current();
    this.focus(current === null ? (direction > 0 ? 0 : count - 1) : (current + direction + count) % count);
  }

  showAll(): void {
    this.current.set(null);
    this.clusterShells.showAll();
  }
}

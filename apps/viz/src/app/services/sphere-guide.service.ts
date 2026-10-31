import { Injectable, effect, inject, untracked } from '@angular/core';

import { SphereGuides } from '../core/render/sphere-guides';
import { GraphService } from './graph.service';
import { PhysicsService } from './physics.service';

/** Draws the spheres of the spherical layout in the scene, so it is visible which one each node sits on. */
@Injectable({ providedIn: 'root' })
export class SphereGuideService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private guides: SphereGuides | null = null;

  constructor() {
    effect(() => {
      const radii = this.physics.sphereRadii();
      const visible = this.physics.config().constraints.showSpheres;
      untracked(() => this.guides?.show(visible ? radii : []));
    });
  }

  /** Adds the guides to the scene; returns a function removing them. */
  start(): () => void {
    const guides = new SphereGuides();
    this.guides = guides;
    this.graphs.graph.scene().add(guides.group);
    const radii = this.physics.sphereRadii();
    guides.show(this.physics.config().constraints.showSpheres ? radii : []);

    return () => {
      this.graphs.graph.scene().remove(guides.group);
      guides.clear();
      this.guides = null;
    };
  }
}

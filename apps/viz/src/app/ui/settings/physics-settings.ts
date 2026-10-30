import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import type { DeepPartial } from '../../core/util/deep-merge';
import type { PhysicsConfig } from '../../core/visual-config';
import { PhysicsService } from '../../services/physics.service';
import { SceneService } from '../../services/scene.service';
import { CheckField } from '../fields/check-field';
import { SliderField } from '../fields/slider-field';

@Component({
  selector: 'cv-physics-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, SliderField],
  template: `
    <h3>Physics</h3>
    <div class="row">
      <cv-check label="Running" [checked]="config().isActive" (checkedChange)="update({ isActive: $event })" />
      <button type="button" (click)="scene.applyPhysics()">🔥 Simulate</button>
    </div>
    <div class="row">
      <cv-check label="Planar" [checked]="config().constraints.planar" (checkedChange)="update({ constraints: { planar: $event } })" />
      <cv-check label="Spherical" [checked]="config().constraints.spherical" (checkedChange)="update({ constraints: { spherical: $event } })" />
    </div>
    <cv-slider label="Sphere layers" [min]="1" [max]="10" [step]="1" [value]="config().constraints.sphericalDepth" (valueChange)="update({ constraints: { sphericalDepth: $event } })" />
    <cv-slider label="Repulsion" [step]="0.001" [value]="config().repulsionFactor" (valueChange)="update({ repulsionFactor: $event })" />
    <cv-slider label="Attraction" [step]="0.001" [value]="config().attractionFactor" (valueChange)="update({ attractionFactor: $event })" />
    <cv-slider label="Hierarchy ⟷ Relation" [value]="config().link.relationStrengthFactor" (valueChange)="update({ link: { relationStrengthFactor: $event } })" />
  `,
})
export class PhysicsSettings {
  private readonly physics = inject(PhysicsService);
  protected readonly scene = inject(SceneService);
  protected readonly config = this.physics.config;

  protected update(patch: DeepPartial<PhysicsConfig>): void {
    this.physics.patch(patch);
    this.scene.applyPhysics();
  }
}

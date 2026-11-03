import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { PhysicsService } from '../../services/physics.service';
import { CheckField } from '../fields/check-field';
import { SliderField } from '../fields/slider-field';

/** The few settings that shape the whole placement: the room between the clusters, and a flat arrangement of them. */
@Component({
  selector: 'cv-general-placement',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, SliderField],
  template: `
    <section class="card">
      <h3>General</h3>
      <cv-slider
        label="Spacing"
        [min]="0"
        [max]="8"
        [step]="0.25"
        [value]="constraints().clusterSpacing"
        [live]="false"
        (valueChange)="physics.patch({ constraints: { clusterSpacing: $event } })"
      />
      <cv-check label="Clusters in a plane (2D)" [checked]="constraints().flatClusters" (checkedChange)="physics.patch({ constraints: { flatClusters: $event } })" />
      <p class="muted">The clusters stay spheres; only their centres are kept in one plane.</p>
    </section>
  `,
})
export class GeneralPlacement {
  protected readonly physics = inject(PhysicsService);
  protected readonly constraints = computed(() => this.physics.config().constraints);
}

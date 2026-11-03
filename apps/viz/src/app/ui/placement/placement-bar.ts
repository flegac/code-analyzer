import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { PhysicsService } from '../../services/physics.service';
import { PipelineService } from '../../services/pipeline.service';
import { CheckField } from '../fields/check-field';
import { SliderField } from '../fields/slider-field';

/** The few settings that shape the whole view, always in reach: how many nodes, the room between the clusters, flat arrangement. */
@Component({
  selector: 'cv-placement-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, SliderField],
  styles: `
    :host {
      display: block;
      width: 19rem;
      font-size: 0.78rem;
    }
    header {
      display: flex;
      align-items: center;
      gap: 0.4rem;
    }
    header strong {
      flex: 1;
    }
    .fold {
      padding: 0 0.4rem;
    }
    .body {
      display: flex;
      flex-direction: column;
      gap: 0.3rem;
      margin-top: 0.35rem;
    }
  `,
  template: `
    <header>
      <strong>Placement</strong>
      <button type="button" class="fold" [title]="folded() ? 'Show the placement settings' : 'Hide the placement settings'" (click)="folded.set(!folded())">
        {{ folded() ? '▴' : '▾' }}
      </button>
    </header>
    @if (!folded()) {
      <div class="body">
        <cv-slider
          label="Spacing"
          [min]="0"
          [max]="20"
          [step]="0.5"
          [value]="constraints().clusterSpacing"
          [live]="false"
          (valueChange)="physics.patch({ constraints: { clusterSpacing: $event } })"
        />
        <cv-slider
          label="Max nodes (0: no limit)"
          [min]="0"
          [max]="10000"
          [step]="100"
          [value]="pipeline.detail() ?? 0"
          [live]="false"
          (valueChange)="pipeline.setMaxNodes($event)"
        />
        <cv-check label="Clusters in a plane (2D)" [checked]="constraints().flatClusters" (checkedChange)="physics.patch({ constraints: { flatClusters: $event } })" />
        <cv-check label="Show the spheres" [checked]="constraints().showSpheres" (checkedChange)="physics.patch({ constraints: { showSpheres: $event } })" />
      </div>
    }
  `,
})
export class PlacementBar {
  protected readonly physics = inject(PhysicsService);
  protected readonly pipeline = inject(PipelineService);
  protected readonly constraints = computed(() => this.physics.config().constraints);
  protected readonly folded = signal(false);
}

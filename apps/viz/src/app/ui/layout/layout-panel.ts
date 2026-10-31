import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { LAYOUT_OPTIONS, type LayoutAlgorithm } from '../../core/visual-config';
import { ClusterService } from '../../services/cluster.service';
import { PhysicsService } from '../../services/physics.service';
import { SceneService } from '../../services/scene.service';
import { SelectField } from '../fields/select-field';
import { SliderField } from '../fields/slider-field';
import { ClusterShellsSettings } from '../settings/cluster-shells';
import { PhysicsSettings } from '../settings/physics-settings';

/** Where the nodes go: shown in the Placement tab of the layout popup. The look of the nodes is in Display. */
@Component({
  selector: 'cv-layout-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ClusterShellsSettings, PhysicsSettings, SelectField, SliderField],
  template: `
    <div class="row">
      <button type="button" class="grow" title="Back to the settings of the graph, new layout, camera fitted" (click)="scene.resetRender()">↺ Reset render</button>
    </div>
    <section class="card">
      <h3>Placement</h3>
      <cv-select label="Algorithm" [options]="labels" [value]="current()" (valueChange)="select($event)" />
      @if (config().layout === 'force') {
        <cv-physics-settings />
        <cv-slider label="Collapse depth" [min]="1" [max]="5" [step]="1" [value]="clusters.state().collapseDepth" (valueChange)="clusters.collapseByDepth($event)" />
      } @else {
        <cv-slider label="Level distance" [min]="20" [max]="500" [step]="10" [value]="config().levelDistance" [live]="false" (valueChange)="physics.patch({ levelDistance: $event })" />
      }
    </section>
    <section class="card"><cv-cluster-shells /></section>
  `,
})
export class LayoutPanel {
  protected readonly physics = inject(PhysicsService);
  protected readonly scene = inject(SceneService);
  protected readonly clusters = inject(ClusterService);

  protected readonly config = this.physics.config;
  protected readonly labels = LAYOUT_OPTIONS.map((option) => option.label);
  protected readonly current = computed(() => LAYOUT_OPTIONS.find((option) => option.value === this.config().layout)?.label ?? null);

  protected select(label: string | null): void {
    const layout: LayoutAlgorithm = LAYOUT_OPTIONS.find((option) => option.label === label)?.value ?? 'force';
    this.physics.patch({ layout });
  }
}

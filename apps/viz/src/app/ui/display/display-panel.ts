import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { LAYOUT_OPTIONS, type LayoutAlgorithm } from '../../core/visual-config';
import { PhysicsService } from '../../services/physics.service';
import { SceneService } from '../../services/scene.service';
import { SelectField } from '../fields/select-field';
import { SliderField } from '../fields/slider-field';
import { PhysicsSettings } from '../settings/physics-settings';
import { SettingsPanel } from '../settings/settings-panel';
import { TypeStyles } from './type-styles';

/** Stage 3 of the workflow: how the result is drawn. Types (look of the nodes) and layout (where they go) are separate. */
@Component({
  selector: 'cv-display-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PhysicsSettings, SelectField, SettingsPanel, SliderField, TypeStyles],
  template: `
    <div class="row">
      <button type="button" class="grow" title="Back to the settings of the graph, new layout, camera fitted" (click)="scene.resetRender()">↺ Reset render</button>
    </div>
    <section class="card"><cv-type-styles /></section>
    <section class="card">
      <h3>Layout</h3>
      <cv-select label="Algorithm" [options]="labels" [value]="current()" (valueChange)="select($event)" />
      @if (config().layout !== 'force') {
        <cv-slider label="Level distance" [min]="20" [max]="500" [step]="10" [value]="config().levelDistance" [live]="false" (valueChange)="physics.patch({ levelDistance: $event })" />
      }
      <cv-physics-settings />
    </section>
    <cv-settings-panel />
  `,
})
export class DisplayPanel {
  protected readonly physics = inject(PhysicsService);
  protected readonly scene = inject(SceneService);

  protected readonly config = this.physics.config;
  protected readonly labels = LAYOUT_OPTIONS.map((option) => option.label);
  protected readonly current = computed(() => LAYOUT_OPTIONS.find((option) => option.value === this.config().layout)?.label ?? null);

  protected select(label: string | null): void {
    const layout: LayoutAlgorithm = LAYOUT_OPTIONS.find((option) => option.label === label)?.value ?? 'force';
    this.physics.patch({ layout });
  }
}

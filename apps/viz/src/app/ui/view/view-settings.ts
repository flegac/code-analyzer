import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import type { SphereColors } from '../../core/visual-config';
import { PhysicsService } from '../../services/physics.service';
import { PipelineService } from '../../services/pipeline.service';
import { CheckField } from '../fields/check-field';
import { SliderField } from '../fields/slider-field';
import { InfoIcon } from '../info/info-icon';
import { PANEL_STYLES } from '../legend/panel-styles';

/** The few settings that shape the whole view, in the Configuration panel: the room between clusters, how many nodes, flat arrangement. */
@Component({
  selector: 'cv-view-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, InfoIcon, SliderField],
  template: `
    <h4>View <cv-info heading="View" text="The few settings that shape the whole view: spacing, how many nodes, blocks, flat clusters, boundaries. Each one has its own ⓘ." /></h4>
          <div class="body">
      <cv-slider
        label="Spacing"
        help="spacing"
        [min]="0"
        [max]="20"
        [step]="0.5"
        [value]="constraints().clusterSpacing"
        [live]="false"
        (valueChange)="physics.patch({ constraints: { clusterSpacing: $event } })"
      />
      <cv-slider
        label="Node spacing"
        help="nodeSpacing"
        [min]="0.5"
        [max]="4"
        [step]="0.1"
        [value]="constraints().nodeSpacing"
        [live]="false"
        (valueChange)="physics.patch({ constraints: { nodeSpacing: $event } })"
      />
      <cv-slider label="Max nodes (0: no limit)" help="maxNodes" [min]="0" [max]="10000" [step]="100" [value]="pipeline.detail() ?? 0" [live]="false" (valueChange)="pipeline.setMaxNodes($event)" />
      <cv-check label="Languages in silos" help="languageSilos" [checked]="constraints().languageSilos" (checkedChange)="physics.patch({ constraints: { languageSilos: $event } })" />
      <cv-check label="Sub-projects as blocks" help="projectBlocks" [checked]="constraints().projectBlocks" (checkedChange)="physics.patch({ constraints: { projectBlocks: $event } })" />
      <cv-check label="One block per language" help="splitLanguages" [checked]="pipeline.splitLanguages()" (checkedChange)="pipeline.splitLanguages.set($event)" />
      <cv-check label="Clusters in a plane (2D)" help="flatClusters" [checked]="constraints().flatClusters" (checkedChange)="physics.patch({ constraints: { flatClusters: $event } })" />
      <label class="picker">
        <span>Sphere colours</span>
        <select title="How the cluster spheres are coloured" (change)="physics.patch({ constraints: { sphereColors: $any($event.target).value } })">
          @for (option of sphereOptions; track option.value) {
            <option [value]="option.value" [selected]="option.value === constraints().sphereColors">{{ option.label }}</option>
          }
        </select>
      </label>
      <cv-check label="Cluster boundaries" help="boundaries" [checked]="constraints().showSpheres" (checkedChange)="physics.patch({ constraints: { showSpheres: $event } })" />
      </div>
    
  `,
  styles: [
    PANEL_STYLES,
    `
      :host {
        display: block;
        font-size: 0.78rem;
      }
      .body {
        margin-top: 0.35rem;
      }
      cv-slider,
      cv-check {
        display: block;
      }
      .picker {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        margin: 0.25rem 0;
      }
    `,
  ],
})
export class ViewSettings {
  protected readonly physics = inject(PhysicsService);
  protected readonly pipeline = inject(PipelineService);

  protected readonly constraints = computed(() => this.physics.config().constraints);
  protected readonly sphereOptions: readonly { value: SphereColors; label: string }[] = [
    { value: 'white', label: 'White' },
    { value: 'levels', label: 'By nesting level' },
    { value: 'clusters', label: 'One per cluster' },
  ];
}

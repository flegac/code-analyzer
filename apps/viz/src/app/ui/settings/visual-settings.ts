import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import type { MetricName } from '../../core/metrics/node-metrics';
import { type DeepPartial } from '../../core/util/deep-merge';
import type { VisualConfig } from '../../core/visual-config';
import { PipelineService } from '../../services/pipeline.service';
import { VisualService } from '../../services/visual.service';
import { CheckField } from '../fields/check-field';
import { ColorField } from '../fields/color-field';
import { SelectField } from '../fields/select-field';
import { SliderField } from '../fields/slider-field';

const METRICS: readonly MetricName[] = ['centrality', 'cycles'];

@Component({
  selector: 'cv-visual-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, ColorField, SelectField, SliderField],
  template: `
    <h3>Nodes and labels</h3>
    <div class="row">
      <cv-check label="Nodes" [checked]="config().mesh.isVisible" (checkedChange)="update({ mesh: { isVisible: $event } })" />
      <cv-slider label="Node and card size" [min]="0.05" [max]="1.5" [step]="0.01" [value]="config().mesh.scaling" (valueChange)="update({ mesh: { scaling: $event } })" />
    </div>
    <cv-select label="Radius" emptyLabel="(constant)" [options]="radiusOptions()" [value]="config().mesh.size" (valueChange)="update({ mesh: { size: $event } })" />
    <cv-select label="Color by" emptyLabel="(type or cluster)" [options]="colorOptions()" [value]="config().mesh.color" (valueChange)="update({ mesh: { color: $event } })" />

    <div class="row">
      <cv-check label="Texts" [checked]="config().text.isVisible" (checkedChange)="update({ text: { isVisible: $event } })" />
      <cv-slider label="Scale" [min]="0.1" [max]="3" [step]="0.05" [value]="config().text.scaling" (valueChange)="update({ text: { scaling: $event } })" />
    </div>
    <div class="row">
      <cv-check label="Hide overlaps" [checked]="config().text.declutter" (checkedChange)="update({ text: { declutter: $event } })" />
      <cv-check label="Area labels" [checked]="config().text.areaLabels" (checkedChange)="update({ text: { areaLabels: $event } })" />
    </div>
    <cv-slider label="Label spacing" [min]="0.5" [max]="4" [step]="0.1" [value]="config().text.labelSpacing" (valueChange)="update({ text: { labelSpacing: $event } })" />
    <div class="row">
      <cv-check label="modules" [checked]="config().text.showModule" (checkedChange)="update({ text: { showModule: $event } })" />
      <cv-check label="classes" [checked]="config().text.showClass" (checkedChange)="update({ text: { showClass: $event } })" />
    </div>

    <h3>Links</h3>
    <div class="row">
      <span class="field-label">Hierarchy color</span>
      <cv-color label="Hierarchy color" [value]="config().links.hierarchy.color" (valueChange)="update({ links: { hierarchy: { color: $event } } })" />
    </div>
    <div class="row">
      <span class="field-label">Usage color</span>
      <cv-color label="Usage color" [value]="config().links.relation.color" (valueChange)="update({ links: { relation: { color: $event } } })" />
    </div>

    <div class="row">
      <cv-check label="Links between sub-projects" [checked]="config().links.crossProject.isVisible" (checkedChange)="update({ links: { crossProject: { isVisible: $event } } })" />
      <cv-color label="Sub-project links color" [value]="config().links.crossProject.color" (valueChange)="update({ links: { crossProject: { color: $event } } })" />
    </div>
    <cv-select label="Metrics" [options]="metrics" [value]="config().links.metrics" (valueChange)="update({ links: { metrics: $any($event ?? 'centrality') } })" />
    <cv-slider label="Particles" [max]="10" [step]="1" [value]="config().links.particles" (valueChange)="update({ links: { particles: $event } })" />
    <cv-slider label="Width" [max]="30" [step]="0.1" [value]="config().links.width" (valueChange)="update({ links: { width: $event } })" />
    <label class="row"><input type="checkbox" [checked]="config().links.widthByCount" (change)="update({ links: { widthByCount: $any($event.target).checked } })" /> Width by number of uses</label>
    <cv-slider label="Opacity" [value]="config().links.opacity" (valueChange)="update({ links: { opacity: $event } })" />
  `,
})
export class VisualSettings {
  private readonly visual = inject(VisualService);
  private readonly pipeline = inject(PipelineService);

  protected readonly config = this.visual.config;
  protected readonly metrics = METRICS;
  protected readonly radiusOptions = computed(() => [...METRICS, ...(this.pipeline.output()?.numerics ?? [])]);
  protected readonly colorOptions = computed(() => [...METRICS, ...(this.pipeline.output()?.labels ?? [])]);

  /** Only changes the configuration: the render service works out what to redraw. */
  protected update(patch: DeepPartial<VisualConfig>): void {
    this.visual.patch(patch);
  }
}

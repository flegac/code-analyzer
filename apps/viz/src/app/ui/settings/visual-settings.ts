import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import type { MetricName } from '../../core/metrics/node-metrics';
import { type DeepPartial } from '../../core/util/deep-merge';
import { throttle } from '../../core/util/throttle';
import type { VisualConfig } from '../../core/visual-config';
import { PipelineService } from '../../services/pipeline.service';
import { SceneService } from '../../services/scene.service';
import { VisualService } from '../../services/visual.service';
import { CheckField } from '../fields/check-field';
import { ColorField } from '../fields/color-field';
import { SelectField } from '../fields/select-field';
import { SliderField } from '../fields/slider-field';

const METRICS: readonly MetricName[] = ['centrality', 'cycles'];
const REDRAW_THROTTLE_MS = 100;

@Component({
  selector: 'cv-visual-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, ColorField, SelectField, SliderField],
  template: `
    <h3>Visuals</h3>
    <div class="row">
      <cv-check label="Nodes" [checked]="config().mesh.isVisible" (checkedChange)="update({ mesh: { isVisible: $event } })" />
      <cv-slider label="Scale" [min]="0.1" [max]="1" [value]="config().mesh.scaling" (valueChange)="rescale({ mesh: { scaling: $event } })" />
    </div>
    <cv-select label="Radius" emptyLabel="(constant)" [options]="radiusOptions()" [value]="config().mesh.size" (valueChange)="update({ mesh: { size: $event } })" />

    <div class="row">
      <cv-check label="Texts" [checked]="config().text.isVisible" (checkedChange)="update({ text: { isVisible: $event } })" />
      <cv-slider label="Scale" [min]="0.1" [max]="1" [value]="config().text.scaling" (valueChange)="rescale({ text: { scaling: $event } })" />
    </div>
    <div class="row">
      <cv-check label="modules" [checked]="config().text.showModule" (checkedChange)="update({ text: { showModule: $event } })" />
      <cv-check label="classes" [checked]="config().text.showClass" (checkedChange)="update({ text: { showClass: $event } })" />
    </div>

    <div class="row">
      <cv-check label="Hierarchy" [checked]="config().links.hierarchy.isVisible" (checkedChange)="update({ links: { hierarchy: { isVisible: $event } } })" />
      <cv-color label="Hierarchy color" [value]="config().links.hierarchy.color" (valueChange)="update({ links: { hierarchy: { color: $event } } })" />
    </div>
    <div class="row">
      <cv-check label="Relation" [checked]="config().links.relation.isVisible" (checkedChange)="update({ links: { relation: { isVisible: $event } } })" />
      <cv-color label="Relation color" [value]="config().links.relation.color" (valueChange)="update({ links: { relation: { color: $event } } })" />
    </div>

    <cv-select label="Metrics" [options]="metrics" [value]="config().links.metrics" (valueChange)="changeMetrics($event)" />
    <cv-slider label="Particles" [max]="10" [step]="1" [value]="config().links.particles" (valueChange)="update({ links: { particles: $event } })" />
    <cv-slider label="Width" [max]="30" [step]="0.1" [value]="config().links.width" (valueChange)="update({ links: { width: $event } })" />
    <cv-slider label="Opacity" [value]="config().links.opacity" (valueChange)="update({ links: { opacity: $event } })" />
  `,
})
export class VisualSettings {
  private readonly visual = inject(VisualService);
  private readonly scene = inject(SceneService);
  private readonly pipeline = inject(PipelineService);

  protected readonly config = this.visual.config;
  protected readonly metrics = METRICS;
  protected readonly radiusOptions = computed(() => [...METRICS, ...(this.pipeline.output()?.numerics ?? [])]);

  private readonly redraw = throttle(() => this.scene.applyVisuals(), REDRAW_THROTTLE_MS);
  private readonly resize = throttle(() => this.scene.resizeNodes(), REDRAW_THROTTLE_MS);

  protected update(patch: DeepPartial<VisualConfig>): void {
    this.visual.patch(patch);
    this.redraw();
  }

  protected rescale(patch: DeepPartial<VisualConfig>): void {
    this.visual.patch(patch);
    this.resize();
  }

  protected changeMetrics(metric: string | null): void {
    this.visual.patch({ links: { metrics: (metric ?? 'centrality') as MetricName } });
    this.scene.changeMetrics();
  }
}

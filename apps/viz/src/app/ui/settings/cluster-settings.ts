import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { PipelineService } from '../../services/pipeline.service';
import { ClusterService } from '../../services/cluster.service';
import { SceneService } from '../../services/scene.service';
import { SelectField } from '../fields/select-field';
import { SliderField } from '../fields/slider-field';

@Component({
  selector: 'cv-cluster-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SelectField, SliderField],
  template: `
    <h3>Cluster</h3>
    <cv-select label="Group by" emptyLabel="Hierarchy depth" [options]="categories()" [value]="attribute()" (valueChange)="groupByAttribute($event)" />
    <cv-slider label="Color depth" [min]="1" [max]="5" [step]="1" [value]="colorDepth()" (valueChange)="groupByDepth($event)" />
    <cv-slider label="Color clusters" [min]="1" [max]="20" [step]="1" [value]="colorClusters()" [live]="false" (valueChange)="groupByWard($event)" />
    <cv-slider label="Collapse depth" [min]="1" [max]="5" [step]="1" [value]="collapseDepth()" (valueChange)="collapseByDepth($event)" />
  `,
})
export class ClusterSettings {
  private readonly clusters = inject(ClusterService);
  private readonly scene = inject(SceneService);
  private readonly pipeline = inject(PipelineService);

  protected readonly categories = computed(() => this.pipeline.output()?.categories ?? []);
  protected readonly attribute = signal<string | null>(null);
  protected readonly colorDepth = signal(3);
  protected readonly colorClusters = signal(5);
  protected readonly collapseDepth = signal(5);

  protected groupByAttribute(attribute: string | null): void {
    this.attribute.set(attribute);
    if (attribute === null) this.clusters.groupByDepth(this.colorDepth());
    else this.clusters.groupByAttribute(attribute);
    this.scene.applyVisuals();
  }

  protected groupByDepth(depth: number): void {
    this.attribute.set(null);
    this.colorDepth.set(depth);
    this.clusters.groupByDepth(depth);
    this.scene.applyVisuals();
  }

  protected groupByWard(count: number): void {
    this.colorClusters.set(count);
    this.clusters.groupByWard(count);
    this.scene.applyVisuals();
  }

  protected collapseByDepth(depth: number): void {
    this.collapseDepth.set(depth);
    this.clusters.collapseByDepth(depth);
    this.scene.applyPhysics();
  }
}

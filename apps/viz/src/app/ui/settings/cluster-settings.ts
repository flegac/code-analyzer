import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { ClusterService } from '../../services/cluster.service';
import { PipelineService } from '../../services/pipeline.service';
import { VisualService } from '../../services/visual.service';
import { SelectField } from '../fields/select-field';
import { SliderField } from '../fields/slider-field';

@Component({
  selector: 'cv-cluster-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SelectField, SliderField],
  template: `
    @if (colorByCluster()) {
    <section class="card">
    <h3>Cluster colors</h3>
    <cv-select label="Group by" emptyLabel="Hierarchy (opened level by level)" [options]="categories()" [value]="state().attribute" (valueChange)="clusters.groupByAttribute($event)" />
    <cv-slider label="Color depth" [min]="1" [max]="5" [step]="1" [value]="state().colorDepth" (valueChange)="clusters.groupByDepth($event)" />
    <cv-slider label="Color clusters" [min]="1" [max]="20" [step]="1" [value]="state().colorClusters" [live]="false" (valueChange)="clusters.groupByWard($event)" />
    </section>
    }
  `,
})
export class ClusterSettings {
  protected readonly clusters = inject(ClusterService);
  private readonly pipeline = inject(PipelineService);
  private readonly visual = inject(VisualService);

  /** The cluster palette only matters when the nodes are not colored by their type. */
  protected readonly colorByCluster = computed(() => this.visual.config().types.colorBy === 'group');

  protected readonly state = this.clusters.state;
  protected readonly categories = computed(() => this.pipeline.output()?.categories ?? []);
}

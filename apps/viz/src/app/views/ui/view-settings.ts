import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';

import type { SphereColors } from '../model/visual-config';
import { ClusterStoreService } from '../../layout/clusters/services/cluster-store.service';
import { ClusterRelationsService } from '../../layout/clusters/services/cluster-relations.service';
import { LayoutService } from '../../shell/services/layout.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { PipelineService } from '../services/pipeline.service';
import { CheckField } from '../../shared/ui/check-field';
import { SliderField } from '../../shared/ui/slider-field';
import { InfoIcon } from '../../shared/ui/info-icon';
import { PANEL_STYLES } from './panel-styles';
import { ClusterDetailService } from '../../layout/clusters/services/cluster-detail.service';

/** The few settings that shape the whole view, in the Configuration panel: the room between clusters, how many nodes, flat arrangement. */
@Component({
  selector: 'cv-view-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, InfoIcon, SliderField],
  template: `
    @if (!advanced()) {
      <h4>View <cv-info heading="View" text="What shapes the whole view. The spacing is here, the rest under Advanced. Each one has its own ⓘ." /></h4>
    }
          <div class="body">
      @if (!advanced()) {
      <cv-slider
        label="Spacing"
        help="spacing"
        [min]="0"
        [max]="20"
        [step]="0.5"
        [value]="constraints().clusterSpacing"
        (valueChange)="physics.patch({ constraints: { clusterSpacing: $event } })"
      />
      @if (!physics.flatView()) {
        @if (hasExchanges()) {
          <button type="button" class="matrix" title="The uses between clusters as a table: who depends on whom, and the cycles" (click)="layout.matrixOpen.set(!layout.matrixOpen())">Dependency matrix</button>
        }
        <cv-check label="Close distant clusters" help="closeDistant" [checked]="details.detail()" (checkedChange)="details.detail.set($event)" />
      }
      }
      @if (advanced()) {
      <cv-slider
        label="Node spacing"
        help="nodeSpacing"
        [min]="0.5"
        [max]="4"
        [step]="0.1"
        [value]="constraints().nodeSpacing"
        (valueChange)="physics.patch({ constraints: { nodeSpacing: $event } })"
      />
      <cv-slider label="Max nodes (0: no limit)" help="maxNodes" [every]="400" [min]="0" [max]="10000" [step]="100" [value]="pipeline.detail() ?? 0" (valueChange)="pipeline.setMaxNodes($event)" />
      <cv-check label="Languages in silos" help="languageSilos" [checked]="constraints().languageSilos" (checkedChange)="physics.patch({ constraints: { languageSilos: $event } })" />
      <cv-check label="Sub-projects as blocks" help="projectBlocks" [checked]="constraints().projectBlocks" (checkedChange)="physics.patch({ constraints: { projectBlocks: $event } })" />
      <cv-check label="One block per language" help="splitLanguages" [checked]="pipeline.splitLanguages()" (checkedChange)="pipeline.splitLanguages.set($event)" />
      @if (!physics.flatView()) {
        <cv-check label="Clusters in a plane (2D)" help="flatClusters" [checked]="constraints().flatClusters" (checkedChange)="physics.patch({ constraints: { flatClusters: $event } })" />
      }
      <label class="field">
        <span class="field-label">Sphere colours</span>
        <select title="How the cluster spheres are coloured" (change)="physics.patch({ constraints: { sphereColors: $any($event.target).value } })">
          @for (option of sphereOptions; track option.value) {
            <option [value]="option.value" [selected]="option.value === constraints().sphereColors">{{ option.label }}</option>
          }
        </select>
        <span class="field-help"></span>
      </label>
      <cv-check label="Cluster boundaries" help="boundaries" [checked]="constraints().showSpheres" (checkedChange)="physics.patch({ constraints: { showSpheres: $event } })" />
      }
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
      .matrix {
        margin: 0.3rem 0;
      }
      cv-slider,
      cv-check {
        display: block;
      }
    `,
  ],
})
export class ViewSettings {
  /** The settings seldom touched, instead of those of every day. */
  readonly advanced = input(false);

  protected readonly details = inject(ClusterDetailService);
  protected readonly layout = inject(LayoutService);
  protected readonly physics = inject(PhysicsService);
  protected readonly pipeline = inject(PipelineService);
  private readonly relations = inject(ClusterRelationsService);
  private readonly store = inject(ClusterStoreService);

  /** Whether any cluster uses another: not so when the clusters are the sub-projects. */
  protected readonly hasExchanges = computed(() => {
    this.store.clusters();
    this.store.linkRevision();
    return this.relations.exchanges().length > 0;
  });
  protected readonly constraints = computed(() => this.physics.config().constraints);
  protected readonly sphereOptions: readonly { value: SphereColors; label: string }[] = [
    { value: 'white', label: 'White' },
    { value: 'levels', label: 'By nesting level' },
    { value: 'clusters', label: 'One per cluster' },
  ];
}

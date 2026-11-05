import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { PhysicsService } from '../../services/physics.service';
import { PipelineService } from '../../services/pipeline.service';
import { ProblemService } from '../../services/problem.service';
import { CheckField } from '../fields/check-field';
import { SliderField } from '../fields/slider-field';
import { InfoIcon } from '../info/info-icon';
import { PANEL_STYLES } from '../legend/panel-styles';
import { ProblemsDialog } from '../placement/problems-dialog';

/** The few settings that shape the whole view, always in reach: the room between clusters, how many nodes, flat arrangement. */
@Component({
  selector: 'cv-view-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, InfoIcon, ProblemsDialog, SliderField],
  template: `
    <header>
      <strong>View</strong>
      <cv-info heading="View" text="The few settings that shape the whole view, always in reach. Each one has its own ⓘ." />
      <button type="button" class="fold" [title]="folded() ? 'Show the settings' : 'Hide the settings'" (click)="folded.set(!folded())">{{ folded() ? '▴' : '▾' }}</button>
    </header>
    @if (explaining()) {
      <cv-problems-dialog (closed)="explaining.set(false)" />
    }
    @if (!folded()) {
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
      <cv-slider label="Max nodes (0: no limit)" help="maxNodes" [min]="0" [max]="10000" [step]="100" [value]="pipeline.detail() ?? 0" [live]="false" (valueChange)="pipeline.setMaxNodes($event)" />
      <cv-check label="Sub-projects as blocks" help="projectBlocks" [checked]="constraints().projectBlocks" (checkedChange)="physics.patch({ constraints: { projectBlocks: $event } })" />
      <cv-check label="One block per language" help="splitLanguages" [checked]="pipeline.splitLanguages()" (checkedChange)="pipeline.splitLanguages.set($event)" />
      <cv-check label="Clusters in a plane (2D)" help="flatClusters" [checked]="constraints().flatClusters" (checkedChange)="physics.patch({ constraints: { flatClusters: $event } })" />
      <div class="inline">
        <cv-check label="Colour by design problems" help="problems" [checked]="problems.enabled()" (checkedChange)="problems.enabled.set($event)" />
        <button type="button" title="How the problems are measured, rule by rule" (click)="explaining.set(true)">Rules…</button>
      </div>
      <cv-check label="Cluster boundaries" help="boundaries" [checked]="constraints().showSpheres" (checkedChange)="physics.patch({ constraints: { showSpheres: $event } })" />
      </div>
    }
  `,
  styles: [
    PANEL_STYLES,
    `
      :host {
        display: block;
        width: 19rem;
        font-size: 0.78rem;
      }
      .body {
        margin-top: 0.35rem;
      }
      cv-slider,
      cv-check {
        display: block;
      }
      .inline {
        display: flex;
        align-items: center;
        gap: 0.4rem;
      }
    `,
  ],
})
export class ViewSettings {
  protected readonly physics = inject(PhysicsService);
  protected readonly pipeline = inject(PipelineService);
  protected readonly problems = inject(ProblemService);

  protected readonly folded = signal(false);
  protected readonly explaining = signal(false);
  protected readonly constraints = computed(() => this.physics.config().constraints);
}

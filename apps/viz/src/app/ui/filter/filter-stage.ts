import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { DETAIL_PRESETS } from '../../core/pipeline/detail';
import { PipelineService } from '../../services/pipeline.service';
import { ProjectService } from '../../services/project.service';
import { BlockList } from '../pipeline/block-list';
import { FilterPanel } from './filter-panel';
import { FilterTemplates } from './filter-templates';

/** Stage 3 of the workflow: which nodes and links to keep among those of the active relations. */
@Component({
  selector: 'cv-filter-stage',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .presets {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    .presets button.active {
      border-color: var(--accent);
      background: rgba(79, 140, 255, 0.28);
    }
  `,
  imports: [BlockList, FilterPanel, FilterTemplates],
  template: `
    <cv-filter-templates />
    @if (project()) {
      <p class="muted summary">
        Kept: <strong>{{ nodes() }} nodes · {{ edges() }} links</strong>
      </p>

      <section class="card">
        <h3>Level of detail</h3>
        <div class="presets">
          @for (preset of presets; track preset.id) {
            <button type="button" [class.active]="pipeline.detail() === preset.budget" [title]="preset.hint" (click)="pipeline.setDetail(preset)">
              {{ preset.label }}
            </button>
          }
        </div>
        <p class="muted">
          @if (pipeline.detail(); as budget) {
            At most {{ budget }} nodes: the biggest parts are opened first, what stays closed stands for what is below it.
          } @else {
            No limit on the number of nodes.
          }
        </p>
      </section>

      <cv-block-list stage="filter" emptyLabel="No filter: everything the relations hold is shown. Add one below." />

      <details class="card">
        <summary>Pick nodes by hand</summary>
        <cv-filter-panel />
      </details>
    } @else {
      <p class="muted">Open a graph from the catalogue first.</p>
    }
  `,
})
export class FilterStage {
  protected readonly pipeline = inject(PipelineService);
  protected readonly presets = DETAIL_PRESETS;
  private readonly projects = inject(ProjectService);

  protected readonly project = this.projects.project;
  protected readonly nodes = computed(() => this.pipeline.result()?.graph.nodes.length ?? 0);
  protected readonly edges = computed(() => this.pipeline.result()?.graph.edges.length ?? 0);
}

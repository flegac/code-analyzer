import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { PipelineService } from '../../services/pipeline.service';
import { ProjectService } from '../../services/project.service';
import { BlockList } from '../pipeline/block-list';
import { FilterPanel } from './filter-panel';

/** Stage 3 of the workflow: which nodes and links to keep among those of the active relations. */
@Component({
  selector: 'cv-filter-stage',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BlockList, FilterPanel],
  template: `
    @if (project()) {
      <p class="muted summary">
        Kept: <strong>{{ nodes() }} nodes · {{ edges() }} links</strong>
      </p>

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
  private readonly pipeline = inject(PipelineService);
  private readonly projects = inject(ProjectService);

  protected readonly project = this.projects.project;
  protected readonly nodes = computed(() => this.pipeline.result()?.graph.nodes.length ?? 0);
  protected readonly edges = computed(() => this.pipeline.result()?.graph.edges.length ?? 0);
}

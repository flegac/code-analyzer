import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { PipelineService } from '../../services/pipeline.service';
import { ProjectService } from '../../services/project.service';
import { VisualService } from '../../services/visual.service';
import { CheckField } from '../fields/check-field';
import { BlockList } from '../pipeline/block-list';
import { PerspectivePicker } from '../pipeline/perspective-picker';

/** Stage 2 of the workflow: which relations the graph is made of, and which kinds of objects they join. */
@Component({
  selector: 'cv-relations-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BlockList, CheckField, PerspectivePicker],
  template: `
    @if (project(); as current) {
      <p class="muted summary">
        {{ current.graph.nodes.length }} nodes · {{ current.graph.edges.length }} links →
        <strong>{{ outputNodes() }} nodes · {{ outputEdges() }} links</strong>
      </p>

      <cv-perspective-picker />

      <section class="card">
        <h3>Active relations</h3>
        <cv-check
          label="Hierarchy: folders, files, classes and their members"
          [checked]="links().hierarchy.isVisible"
          (checkedChange)="visual.patch({ links: { hierarchy: { isVisible: $event } } })"
        />
        <cv-check
          label="Usage: imports, calls, reads, writes, inheritance, types"
          [checked]="links().relation.isVisible"
          (checkedChange)="visual.patch({ links: { relation: { isVisible: $event } } })"
        />
      </section>

      <div class="row">
        <select class="grow" (change)="applyView($any($event.target).value); $any($event.target).value = ''">
          <option value="">Start from a view…</option>
          @for (view of views(); track view.name) {
            <option [value]="view.name">{{ view.name }}</option>
          }
        </select>
        <button type="button" title="Back to the initial relations and filters" (click)="pipeline.reset(current)">↺</button>
        <button type="button" title="Remove every block, relations and filters" (click)="pipeline.clear()">🗑</button>
      </div>

      <cv-block-list stage="relations" emptyLabel="No block: every object and relation is kept. Add one below." />
    } @else {
      <p class="muted">Open a graph from the catalogue first.</p>
    }
  `,
})
export class RelationsPanel {
  protected readonly pipeline = inject(PipelineService);
  protected readonly visual = inject(VisualService);
  private readonly projects = inject(ProjectService);

  protected readonly project = this.projects.project;
  protected readonly links = computed(() => this.visual.config().links);
  protected readonly views = computed(() => this.projects.project()?.graph.views ?? []);
  protected readonly outputNodes = computed(() => this.pipeline.result()?.graph.nodes.length ?? 0);
  protected readonly outputEdges = computed(() => this.pipeline.result()?.graph.edges.length ?? 0);

  protected applyView(name: string): void {
    const view = this.views().find((candidate) => candidate.name === name);
    if (view) this.pipeline.applyView(view);
  }
}

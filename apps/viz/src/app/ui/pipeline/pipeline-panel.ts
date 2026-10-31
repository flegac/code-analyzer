import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import type { Block, StepResult } from '../../core/pipeline/block';
import { definitionOf, groupedDefinitions } from '../../core/pipeline/registry';
import { PipelineService } from '../../services/pipeline.service';
import { ProjectService } from '../../services/project.service';
import { FilterPanel } from '../filter/filter-panel';
import { PerspectivePicker } from './perspective-picker';
import { BlockForm } from './block-form';

/** Stage 2 of the workflow: the blocks applied, in order, to the graph chosen in the catalogue. */
@Component({
  selector: 'cv-pipeline-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BlockForm, FilterPanel, PerspectivePicker],
  template: `
    @if (project(); as current) {
      <p class="muted summary">
        {{ current.graph.nodes.length }} nodes · {{ current.graph.edges.length }} links →
        <strong>{{ outputNodes() }} nodes · {{ outputEdges() }} links</strong>
      </p>

      <cv-perspective-picker />

      <div class="row">
        <select class="grow" (change)="applyView($any($event.target).value); $any($event.target).value = ''">
          <option value="">Start from a view…</option>
          @for (view of views(); track view.name) {
            <option [value]="view.name">{{ view.name }}</option>
          }
        </select>
        <button type="button" title="Back to the initial pipeline" (click)="pipeline.reset(current)">↺</button>
        <button type="button" title="Remove every block" (click)="pipeline.clear()">🗑</button>
      </div>

      @for (block of pipeline.blocks(); track block.id; let first = $first; let last = $last) {
        <section class="card block" [class.disabled]="!block.enabled" [class.failed]="step(block)?.error">
          <header class="block-head">
            <input type="checkbox" [checked]="block.enabled" (change)="pipeline.setEnabled(block.id, $any($event.target).checked)" [title]="block.enabled ? 'Disable' : 'Enable'" />
            <strong class="grow" [title]="definition(block)?.description ?? ''">{{ definition(block)?.label ?? block.type }}</strong>
            <button type="button" title="Move up" [disabled]="first" (click)="pipeline.move(block.id, -1)">▲</button>
            <button type="button" title="Move down" [disabled]="last" (click)="pipeline.move(block.id, 1)">▼</button>
            <button type="button" title="Remove" (click)="pipeline.remove(block.id)">✕</button>
          </header>
          @if (definition(block); as def) {
            <cv-block-form [block]="block" [fields]="def.fields" (paramChange)="pipeline.setParam(block.id, $event.key, $event.value)" />
          }
          @if (step(block); as result) {
            <p class="muted step">
              → {{ result.nodes }} nodes · {{ result.edges }} links
              @if (result.info) {
                · {{ result.info }}
              }
            </p>
            @if (result.error) {
              <p class="error-text">{{ result.error }}</p>
            }
          }
        </section>
      } @empty {
        <p class="muted">No block: the whole graph is shown. Add one below.</p>
      }

      <select class="add" (change)="add($any($event.target).value); $any($event.target).value = ''">
        <option value="">＋ Add a block…</option>
        @for (group of groups; track group.group) {
          <optgroup [label]="group.label">
            @for (definition of group.definitions; track definition.type) {
              <option [value]="definition.type" [title]="definition.description">{{ definition.label }}</option>
            }
          </optgroup>
        }
      </select>

      <details class="card">
        <summary>Pick nodes by hand</summary>
        <cv-filter-panel />
      </details>
    } @else {
      <p class="muted">Open a graph from the catalogue first.</p>
    }
  `,
})
export class PipelinePanel {
  protected readonly pipeline = inject(PipelineService);
  private readonly projects = inject(ProjectService);

  protected readonly groups = groupedDefinitions();
  protected readonly project = this.projects.project;
  protected readonly views = computed(() => this.projects.project()?.graph.views ?? []);
  protected readonly outputNodes = computed(() => this.pipeline.result()?.graph.nodes.length ?? 0);
  protected readonly outputEdges = computed(() => this.pipeline.result()?.graph.edges.length ?? 0);
  private readonly steps = computed(() => new Map((this.pipeline.result()?.steps ?? []).map((step) => [step.blockId, step] as const)));

  protected definition(block: Block) {
    return definitionOf(block.type);
  }

  protected step(block: Block): StepResult | undefined {
    return this.steps().get(block.id);
  }

  protected add(type: string): void {
    if (type) this.pipeline.add(type);
  }

  protected applyView(name: string): void {
    const view = this.views().find((candidate) => candidate.name === name);
    if (view) this.pipeline.applyView(view);
  }
}

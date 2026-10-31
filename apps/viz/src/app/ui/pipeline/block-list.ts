import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';

import type { Block, BlockStage, StepResult } from '../../core/pipeline/block';
import { definitionOf, groupedDefinitions } from '../../core/pipeline/registry';
import { PipelineService } from '../../services/pipeline.service';
import { BlockForm } from './block-form';

/** The blocks of one workflow stage, each editable, with a menu to add more of that stage. */
@Component({
  selector: 'cv-block-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BlockForm],
  template: `
    @for (block of blocks(); track block.id; let first = $first; let last = $last) {
      <section class="card block" [class.disabled]="!block.enabled" [class.failed]="step(block)?.error">
        <header class="block-head">
          <input type="checkbox" [checked]="block.enabled" (change)="pipeline.setEnabled(block.id, $any($event.target).checked)" [title]="block.enabled ? 'Disable' : 'Enable'" />
          <strong class="grow" [title]="definition(block)?.description ?? ''">{{ definition(block)?.label ?? block.type }}</strong>
          <button type="button" title="Move up" [disabled]="first" (click)="pipeline.move(block.id, -1, stage())">▲</button>
          <button type="button" title="Move down" [disabled]="last" (click)="pipeline.move(block.id, 1, stage())">▼</button>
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
      <p class="muted">{{ emptyLabel() }}</p>
    }

    <select class="add" (change)="add($any($event.target).value); $any($event.target).value = ''">
      <option value="">＋ Add…</option>
      @for (group of groups(); track group.group) {
        <optgroup [label]="group.label">
          @for (definition of group.definitions; track definition.type) {
            <option [value]="definition.type" [title]="definition.description">{{ definition.label }}</option>
          }
        </optgroup>
      }
    </select>
  `,
})
export class BlockList {
  protected readonly pipeline = inject(PipelineService);

  readonly stage = input.required<BlockStage>();
  readonly emptyLabel = input('Nothing here yet.');

  protected readonly blocks = computed(() => this.pipeline.blocksIn(this.stage()));
  protected readonly groups = computed(() => groupedDefinitions(this.stage()));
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
}

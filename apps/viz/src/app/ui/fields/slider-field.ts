import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';

import type { HelpId } from '../../core/help/help-topics';
import { InfoIcon } from '../info/info-icon';

@Component({
  selector: 'cv-slider',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InfoIcon],
  template: `
    <label class="field">
      <span class="field-label">{{ label() }}</span>
      <span class="field-value">{{ shown() }}</span>
      @if (help(); as topic) {
        <cv-info [topic]="topic" />
      }
      <input
        type="range"
        [min]="min()"
        [max]="max()"
        [step]="step()"
        [value]="value()"
        (input)="dragged($event)"
        (change)="released($event)"
      />
    </label>
  `,
})
export class SliderField {
  readonly label = input.required<string>();
  readonly value = input.required<number>();
  readonly min = input(0);
  readonly max = input(1);
  readonly step = input(0.01);
  readonly help = input<HelpId | null>(null);
  /** Emit while dragging; when false, only once the thumb is released. */
  readonly live = input(true);
  readonly valueChange = output<number>();

  /** The value under the thumb while it is dragged, even when the change is only applied on release. */
  private readonly dragging = signal<number | null>(null);
  protected readonly shown = computed(() => Number((this.dragging() ?? this.value()).toFixed(2)));

  protected dragged(event: Event): void {
    this.dragging.set(valueOf(event));
    if (this.live()) this.valueChange.emit(valueOf(event));
  }

  protected released(event: Event): void {
    if (!this.live()) this.valueChange.emit(valueOf(event));
    this.dragging.set(null);
  }
}

function valueOf(event: Event): number {
  return Number((event.target as HTMLInputElement).value);
}

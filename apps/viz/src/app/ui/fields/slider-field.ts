import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';

import type { HelpId } from '../../core/help/help-topics';
import { Throttle } from '../../core/util/throttle';

/** Least time between two values given while the thumb is dragged: the view follows it without redrawing at every pixel. */
const DRAG_EVERY_MS = 150;
import { InfoIcon } from '../info/info-icon';

@Component({
  selector: 'cv-slider',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InfoIcon],
  template: `
    <label class="field">
      <span class="field-label" [title]="label()">{{ label() }}</span>
      <input
        type="range"
        [min]="min()"
        [max]="max()"
        [step]="step()"
        [value]="value()"
        (input)="dragged($event)"
        (change)="released($event)"
      />
      <span class="field-value">{{ shown() }}</span>
      <span class="field-help">
        @if (help(); as topic) {
          <cv-info [topic]="topic" />
        }
      </span>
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
  /** Least time in ms between two values given while the thumb is dragged. */
  readonly every = input(DRAG_EVERY_MS);
  /** The value, given while the thumb is dragged (at most every `every` ms) and once more where it is released. */
  readonly valueChange = output<number>();

  /** The value under the thumb while it is dragged, before the view has followed it. */
  private readonly dragging = signal<number | null>(null);
  protected readonly shown = computed(() => Number((this.dragging() ?? this.value()).toFixed(2)));
  private emitted: number | null = null;
  private throttle: Throttle<number> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.throttle?.cancel());
  }

  protected dragged(event: Event): void {
    const value = valueOf(event);
    this.dragging.set(value);
    this.throttle ??= new Throttle((next: number) => this.give(next), this.every());
    this.throttle.push(value);
  }

  protected released(event: Event): void {
    this.throttle?.cancel();
    this.give(valueOf(event));
    this.emitted = null;
    this.dragging.set(null);
  }

  private give(value: number): void {
    if (value === this.emitted) return;
    this.emitted = value;
    this.valueChange.emit(value);
  }
}

function valueOf(event: Event): number {
  return Number((event.target as HTMLInputElement).value);
}

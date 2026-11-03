import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import type { HelpId } from '../../core/help/help-topics';
import { InfoIcon } from '../info/info-icon';

@Component({
  selector: 'cv-slider',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InfoIcon],
  template: `
    <label class="field">
      <span class="field-label">{{ label() }}</span>
      @if (help(); as topic) {
        <cv-info [topic]="topic" />
      }
      <input
        type="range"
        [min]="min()"
        [max]="max()"
        [step]="step()"
        [value]="value()"
        (input)="live() && emit($event)"
        (change)="!live() && emit($event)"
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

  protected emit(event: Event): void {
    this.valueChange.emit(Number((event.target as HTMLInputElement).value));
  }
}

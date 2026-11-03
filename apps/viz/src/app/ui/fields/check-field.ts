import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import type { HelpId } from '../../core/help/help-topics';
import { InfoIcon } from '../info/info-icon';

@Component({
  selector: 'cv-check',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InfoIcon],
  template: `
    <label class="field check" (click)="$event.stopPropagation()">
      <input
        type="checkbox"
        [checked]="checked()"
        [indeterminate]="indeterminate()"
        (change)="checkedChange.emit($any($event.target).checked)"
      />
      <span>{{ label() }}</span>
      @if (help(); as topic) {
        <cv-info [topic]="topic" />
      }
    </label>
  `,
})
export class CheckField {
  readonly label = input.required<string>();
  readonly checked = input.required<boolean>();
  readonly indeterminate = input(false);
  readonly help = input<HelpId | null>(null);
  readonly checkedChange = output<boolean>();
}

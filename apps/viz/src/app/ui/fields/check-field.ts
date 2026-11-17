import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import type { HelpId } from '../../core/help/help-topics';
import { InfoIcon } from '../info/info-icon';

@Component({
  selector: 'cv-check',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InfoIcon],
  template: `
    <label class="field check" (click)="$event.stopPropagation()">
      <span class="field-label" [title]="label()">{{ label() }}</span>
      <input
        type="checkbox"
        [checked]="checked()"
        [indeterminate]="indeterminate()"
        (change)="checkedChange.emit($any($event.target).checked)"
      />
      <span class="field-value"></span>
      <span class="field-help">
        @if (help(); as topic) {
          <cv-info [topic]="topic" />
        }
      </span>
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

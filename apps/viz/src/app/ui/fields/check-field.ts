import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

@Component({
  selector: 'cv-check',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label class="field check" (click)="$event.stopPropagation()">
      <input
        type="checkbox"
        [checked]="checked()"
        [indeterminate]="indeterminate()"
        (change)="checkedChange.emit($any($event.target).checked)"
      />
      <span>{{ label() }}</span>
    </label>
  `,
})
export class CheckField {
  readonly label = input.required<string>();
  readonly checked = input.required<boolean>();
  readonly indeterminate = input(false);
  readonly checkedChange = output<boolean>();
}

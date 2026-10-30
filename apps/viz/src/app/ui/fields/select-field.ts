import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

@Component({
  selector: 'cv-select',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label class="field">
      <span class="field-label">{{ label() }}</span>
      <select (change)="emit($event)">
        @if (emptyLabel(); as empty) {
          <option value="" [selected]="value() === null">{{ empty }}</option>
        }
        @for (option of options(); track option) {
          <option [value]="option" [selected]="option === value()">{{ option }}</option>
        }
      </select>
    </label>
  `,
})
export class SelectField {
  readonly label = input.required<string>();
  readonly options = input.required<readonly string[]>();
  readonly value = input<string | null>(null);
  /** When set, adds an entry meaning "no value" (emitted as null). */
  readonly emptyLabel = input<string | null>(null);
  readonly valueChange = output<string | null>();

  protected emit(event: Event): void {
    this.valueChange.emit((event.target as HTMLSelectElement).value || null);
  }
}

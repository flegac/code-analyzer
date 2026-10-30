import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import chroma from 'chroma-js';

@Component({
  selector: 'cv-color',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <input
      type="color"
      [value]="hex()"
      [attr.aria-label]="label()"
      (change)="valueChange.emit($any($event.target).value)"
    />
  `,
})
export class ColorField {
  readonly label = input.required<string>();
  readonly value = input.required<string>();
  readonly valueChange = output<string>();

  protected readonly hex = computed(() => chroma(this.value()).hex());
}

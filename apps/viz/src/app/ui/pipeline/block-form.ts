import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import type { Block, Field, Params, ParamValue } from '../../core/pipeline/block';
import { CheckField } from '../fields/check-field';

/** Edits the parameters of a block from its field descriptions, whatever the block. */
@Component({
  selector: 'cv-block-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField],
  template: `
    @for (field of fields(); track field.key) {
      <div class="param">
        @switch (field.kind) {
          @case ('number') {
            <label class="field">
              <span class="field-label">{{ field.label }}</span>
              <input
                type="number"
                [min]="$any(field).min ?? null"
                [max]="$any(field).max ?? null"
                [step]="$any(field).step ?? 1"
                [value]="number(field.key)"
                (change)="change(field.key, $any($event.target).valueAsNumber)"
              />
            </label>
          }
          @case ('boolean') {
            <cv-check [label]="field.label" [checked]="flag(field.key)" (checkedChange)="change(field.key, $event)" />
          }
          @case ('text') {
            <label class="field">
              <span class="field-label">{{ field.label }}</span>
              <input type="text" [placeholder]="$any(field).placeholder ?? ''" [value]="text(field.key)" (change)="change(field.key, $any($event.target).value)" />
            </label>
          }
          @case ('select') {
            <label class="field">
              <span class="field-label">{{ field.label }}</span>
              <select (change)="change(field.key, $any($event.target).value)">
                @for (option of $any(field).options; track option.value) {
                  <option [value]="option.value" [selected]="option.value === text(field.key)">{{ option.label }}</option>
                }
              </select>
            </label>
          }
          @case ('multi') {
            <span class="field-label">{{ field.label }}</span>
            <div class="multi">
              @for (option of $any(field).options; track option.value) {
                <cv-check [label]="option.label" [checked]="list(field.key).includes(option.value)" (checkedChange)="toggle(field.key, option.value, $event)" />
              }
            </div>
          }
          @case ('patterns') {
            <label class="field stacked">
              <span class="field-label">{{ field.label }}</span>
              <textarea rows="3" [placeholder]="$any(field).placeholder ?? ''" [value]="list(field.key).join('\\n')" (change)="change(field.key, lines($any($event.target).value))"></textarea>
            </label>
          }
        }
      </div>
    }
  `,
})
export class BlockForm {
  readonly block = input.required<Block>();
  readonly fields = input.required<readonly Field[]>();
  readonly paramChange = output<{ key: string; value: ParamValue }>();

  private params(): Params {
    return this.block().params;
  }

  protected number(key: string): number {
    const value = this.params()[key];
    return typeof value === 'number' ? value : 0;
  }

  protected flag(key: string): boolean {
    return this.params()[key] === true;
  }

  protected text(key: string): string {
    const value = this.params()[key];
    return typeof value === 'string' ? value : '';
  }

  protected list(key: string): string[] {
    const value = this.params()[key];
    return Array.isArray(value) ? value : [];
  }

  protected lines(text: string): string[] {
    return text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  }

  protected toggle(key: string, option: string, enabled: boolean): void {
    const current = this.list(key).filter((value) => value !== option);
    this.change(key, enabled ? [...current, option] : current);
  }

  protected change(key: string, value: ParamValue): void {
    if (typeof value === 'number' && Number.isNaN(value)) return;
    this.paramChange.emit({ key, value });
  }
}

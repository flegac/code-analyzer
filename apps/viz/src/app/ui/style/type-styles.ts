import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { NODE_SHAPES, type NodeShape, type NodeStyle, STYLE_LABELS, styleKeys } from '../../core/render/node-style';
import { VisualService } from '../../services/visual.service';
import { CheckField } from '../fields/check-field';
import { ColorField } from '../fields/color-field';
import { SelectField } from '../fields/select-field';

const COLOR_BY = { type: 'Type (styles below)', group: 'Cluster (see Clusters)' } as const;

/** Color, shape and size of the nodes by type of code object; says nothing about where they are placed. */
@Component({
  selector: 'cv-type-styles',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, ColorField, SelectField],
  styles: `
    .style-row {
      display: grid;
      grid-template-columns: 1fr auto auto 64px;
      align-items: center;
      gap: 6px;
      margin: 4px 0;
    }
    .style-row select,
    .style-row input[type='range'] {
      min-width: 0;
    }
  `,
  template: `
    <h3>Types</h3>
    <cv-check label="Tell methods from functions" [checked]="!types().merge.transformations" (checkedChange)="merge({ transformations: !$event })" />
    <cv-check label="Tell fields from variables and constants" [checked]="!types().merge.data" (checkedChange)="merge({ data: !$event })" />
    <cv-check label="Tell classes, interfaces and enums apart" [checked]="!types().merge.types" (checkedChange)="merge({ types: !$event })" />
    <cv-select label="Color nodes by" [options]="colorByLabels" [value]="colorByLabels[types().colorBy === 'type' ? 0 : 1]" (valueChange)="colorBy($event)" />

    @for (key of keys(); track key) {
      <div class="style-row">
        <span>{{ labels[key] }}</span>
        <cv-color [label]="labels[key] + ' color'" [value]="styleOf(key).color" (valueChange)="update(key, { color: $event })" />
        <select [attr.aria-label]="labels[key] + ' shape'" (change)="update(key, { shape: $any($event.target).value })">
          @for (shape of shapes; track shape) {
            <option [value]="shape" [selected]="shape === styleOf(key).shape">{{ shape }}</option>
          }
        </select>
        <input
          type="range"
          min="0.3"
          max="3"
          step="0.05"
          [attr.aria-label]="labels[key] + ' size'"
          [value]="styleOf(key).size"
          (input)="update(key, { size: +$any($event.target).value })"
        />
      </div>
    }
  `,
})
export class TypeStyles {
  private readonly visual = inject(VisualService);

  protected readonly labels = STYLE_LABELS;
  protected readonly shapes = NODE_SHAPES;
  protected readonly colorByLabels = Object.values(COLOR_BY);
  protected readonly types = computed(() => this.visual.config().types);
  protected readonly keys = computed(() => styleKeys(this.types().merge));

  protected styleOf(key: string): NodeStyle {
    return this.types().styles[key];
  }

  protected merge(patch: Partial<Record<'data' | 'transformations' | 'types', boolean>>): void {
    this.visual.patch({ types: { merge: patch } });
  }

  protected colorBy(label: string | null): void {
    this.visual.patch({ types: { colorBy: label === COLOR_BY.group ? 'group' : 'type' } });
  }

  protected update(key: string, patch: Partial<{ color: string; shape: NodeShape; size: number }>): void {
    this.visual.patch({ types: { styles: { [key]: patch } } });
  }
}

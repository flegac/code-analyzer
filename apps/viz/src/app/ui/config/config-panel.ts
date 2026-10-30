import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { KeyValuePipe } from '@angular/common';

import { type RuleKind, FilterService } from '../../services/filter.service';
import { CheckField } from '../fields/check-field';

@Component({
  selector: 'cv-config-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, KeyValuePipe],
  template: `
    @for (section of sections; track section.kind) {
      <section class="card">
        <h4>{{ section.title }}</h4>
        @for (pattern of filter.rules()[section.kind]; track pattern) {
          <cv-check [label]="pattern" [checked]="filter.isRuleEnabled(section.kind, pattern)" (checkedChange)="filter.setRuleEnabled(section.kind, pattern, $event)" />
        } @empty {
          <p class="muted">none</p>
        }
      </section>
    }
    <section class="card">
      <h4>Groups</h4>
      @for (group of filter.rules().groups | keyvalue; track group.key) {
        <div class="group">
          <strong>{{ group.key }}</strong>
          <div class="tags">
            @for (pattern of group.value; track pattern) {
              <span class="tag">{{ pattern }}</span>
            }
          </div>
        </div>
      } @empty {
        <p class="muted">none</p>
      }
    </section>
  `,
})
export class ConfigPanel {
  protected readonly filter = inject(FilterService);
  protected readonly sections: { kind: RuleKind; title: string }[] = [
    { kind: 'selected', title: 'Selected' },
    { kind: 'excluded', title: 'Excluded' },
  ];
}

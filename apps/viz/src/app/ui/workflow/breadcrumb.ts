import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { LayoutService, WORKFLOW_STEPS } from '../../services/layout.service';

/** The workflow as a breadcrumb along the top of the page: each step opens its panel. */
@Component({
  selector: 'cv-breadcrumb',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="breadcrumb" aria-label="Workflow">
      @for (step of steps; track step.id; let index = $index; let last = $last) {
        <button
          type="button"
          class="crumb"
          [class.active]="layout.sidePanel() === step.id"
          [title]="step.hint + ' (' + step.key + ')'"
          (click)="layout.toggleSidePanel(step.id)"
        >
          <span class="step-number">{{ index + 1 }}</span>{{ step.label }}
        </button>
        @if (!last) {
          <span class="crumb-separator" aria-hidden="true">›</span>
        }
      }
    </nav>
  `,
})
export class Breadcrumb {
  protected readonly layout = inject(LayoutService);
  protected readonly steps = WORKFLOW_STEPS;
}

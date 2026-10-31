import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { PerspectiveService } from '../../services/perspective.service';

/** One click to read the graph as a data-oriented, structural, architectural... view. */
@Component({
  selector: 'cv-perspective-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px;
    }
    .grid button {
      text-align: left;
    }
    .grid button.active {
      border-color: var(--accent);
    }
  `,
  template: `
    <section class="card">
      <h3>Perspective</h3>
      <div class="grid">
        @for (perspective of perspectives.perspectives; track perspective.id) {
          <button
            type="button"
            [class.active]="perspectives.active() === perspective.id"
            [title]="perspective.description"
            (click)="perspectives.apply(perspective.id)"
          >
            {{ perspective.label }}
          </button>
        }
      </div>
    </section>
  `,
})
export class PerspectivePicker {
  protected readonly perspectives = inject(PerspectiveService);
}

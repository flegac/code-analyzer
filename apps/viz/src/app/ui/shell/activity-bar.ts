import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { ACTIVITIES, LayoutService } from '../../services/layout.service';
import { Icon } from './icon';

/** The bar of icons along the left edge: each opens its panel, the table and the renderer sit at the bottom. */
@Component({
  selector: 'cv-activity-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  template: `
    <nav class="activity-bar" aria-label="Panels">
      @for (activity of activities; track activity.id) {
        <button
          type="button"
          class="activity"
          [class.active]="layout.sidePanel() === activity.id"
          [title]="activity.label + ' – ' + activity.hint + ' (' + activity.key + ')'"
          [attr.aria-label]="activity.label"
          (click)="layout.toggleSidePanel(activity.id)"
        >
          <cv-icon [name]="activity.icon" />
        </button>
      }
      <span class="activity-spacer"></span>
      <button type="button" class="activity" [class.active]="layout.tableVisible()" title="Table of the nodes (&)" aria-label="Table" (click)="layout.toggleTable()">
        <cv-icon name="table" />
      </button>
      <button type="button" class="activity" [class.active]="layout.debugVisible()" title="Renderer" aria-label="Renderer" (click)="layout.toggleDebug()">
        <cv-icon name="terminal" />
      </button>
    </nav>
  `,
})
export class ActivityBar {
  protected readonly layout = inject(LayoutService);
  protected readonly activities = ACTIVITIES;
}

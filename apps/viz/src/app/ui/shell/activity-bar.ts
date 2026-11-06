import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import type { IconName } from '../../core/util/icon-paths';
import { ACTIVITIES, LayoutService } from '../../services/layout.service';
import { ReportService } from '../../services/report.service';
import { Icon } from './icon';

interface Button {
  label: string;
  icon: IconName;
  active: boolean;
  disabled?: boolean;
  run: () => void;
}

/** The views as buttons down the left edge, like the activity bar of an IDE: panels first, then what opens apart. */
@Component({
  selector: 'cv-activity-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  styles: `
    :host {
      display: flex;
      flex: 0 0 44px;
      flex-direction: column;
      gap: 2px;
      padding: 6px 4px;
      background: #1d2026;
      border-right: 1px solid var(--border);
    }
    button {
      display: grid;
      place-items: center;
      height: 36px;
      color: var(--muted);
      background: none;
      border: 0;
      border-left: 2px solid transparent;
      border-radius: 4px;
      cursor: pointer;
    }
    button:hover:not(:disabled) {
      color: var(--text);
    }
    button.active {
      color: var(--text);
      border-left-color: var(--accent);
    }
    button:disabled {
      opacity: 0.35;
      cursor: default;
    }
    hr {
      width: 100%;
      margin: 6px 0;
      border: 0;
      border-top: 1px solid var(--border);
    }
  `,
  template: `
    <nav aria-label="Views">
      @for (group of groups(); track $index) {
        @if ($index > 0) {
          <hr />
        }
        @for (button of group; track button.label) {
          <button type="button" [class.active]="button.active" [disabled]="button.disabled" [title]="button.label" [attr.aria-label]="button.label" [attr.aria-pressed]="button.active" (click)="button.run()">
            <cv-icon [name]="button.icon" />
          </button>
        }
      }
    </nav>
  `,
})
export class ActivityBar {
  private readonly layout = inject(LayoutService);
  private readonly report = inject(ReportService);

  protected readonly groups = computed<Button[][]>(() => [
    ACTIVITIES.map((activity) => ({
      label: `${activity.label} (${activity.key}) — ${activity.hint}`,
      icon: activity.icon,
      active: this.layout.sidePanel() === activity.id,
      run: () => this.layout.toggleSidePanel(activity.id),
    })),
    [
      { label: 'Table of the nodes (&)', icon: 'table', active: this.layout.tableVisible(), run: () => this.layout.toggleTable() },
      { label: 'Table of the problems', icon: 'alert', active: this.layout.problemsTableVisible(), run: () => this.layout.toggleProblemsTable() },
      { label: 'Clusters list', icon: 'clusters', active: this.layout.clustersVisible(), run: () => this.layout.toggleClusters() },
      { label: 'Statistics', icon: 'chart', active: this.layout.statsOpen(), run: () => this.layout.statsOpen.update((open) => !open) },
      { label: 'Problems report', icon: 'report', active: this.report.open(), disabled: !this.report.hasProject(), run: () => void this.report.show() },
    ],
  ]);
}

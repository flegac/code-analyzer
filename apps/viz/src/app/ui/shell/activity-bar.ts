import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import type { IconName } from '../../core/util/icon-paths';
import { DockService } from '../../services/dock.service';
import { ACTIVITY_GROUPS, LayoutService } from '../../services/layout.service';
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
  private readonly dock = inject(DockService);
  private readonly layout = inject(LayoutService);
  private readonly report = inject(ReportService);

  protected readonly groups = computed<Button[][]>(() => [
    ...ACTIVITY_GROUPS.map((group) =>
      group.map((activity) => ({
        label: `${activity.label}${activity.key ? ` (${activity.key})` : ''} — ${activity.hint}`,
        icon: activity.icon,
        active: this.dock.isShown(activity.id),
        run: () => this.dock.toggle(activity.id),
      })),
    ),
    [
      { label: 'Statistics', icon: 'chart', active: this.layout.statsOpen(), run: () => this.layout.statsOpen.update((open) => !open) },
      { label: 'Problems report', icon: 'report', active: this.report.open(), disabled: !this.report.hasProject(), run: () => void this.report.show() },
    ],
  ]);
}

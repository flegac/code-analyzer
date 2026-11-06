import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';

import type { PanelId, ZoneId } from '../../core/dock/dock-model';
import { DockService } from '../../services/dock.service';
import { ACTIVITIES, type Activity } from '../../services/layout.service';
import { Icon } from './icon';

type Side = 'left' | 'right';

interface Section {
  zone: ZoneId;
  buttons: readonly Activity[];
}

/**
 * The buttons of the panels along an edge, like the tool windows bar of an IDE: the panels that open on the left are at
 * the top of the left bar, those that open at the bottom at the bottom of it, those that open on the right in the right
 * bar. A button dragged to another place changes where its panel opens.
 */
@Component({
  selector: 'cv-activity-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  styles: `
    :host {
      display: flex;
      flex: 0 0 44px;
      flex-direction: column;
      justify-content: space-between;
      padding: 6px 4px;
      background: #1d2026;
    }
    :host(.left) {
      border-right: 1px solid var(--border);
    }
    :host(.right) {
      border-left: 1px solid var(--border);
    }
    .section {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-height: 36px;
      border-radius: 4px;
    }
    .section.target {
      outline: 1px dashed var(--muted);
      outline-offset: -2px;
    }
    .section.target.over {
      outline-color: var(--accent);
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
    :host(.right) button {
      border-left: 0;
      border-right: 2px solid transparent;
    }
    button:hover {
      color: var(--text);
    }
    button.active {
      color: var(--text);
      border-color: var(--accent);
    }
  `,
  host: { '[class]': 'side()' },
  template: `
    @for (section of sections(); track section.zone) {
      <div class="section" [class.target]="dock.dragging()" [class.over]="over === section.zone" (dragover)="allowDrop($event, section.zone)" (dragleave)="over = null" (drop)="drop($event, section.zone)">
        @for (activity of section.buttons; track activity.id) {
          <button
            type="button"
            draggable="true"
            [class.active]="dock.isShown(activity.id)"
            [title]="label(activity)"
            [attr.aria-label]="activity.label"
            [attr.aria-pressed]="dock.isShown(activity.id)"
            (click)="dock.toggle(activity.id)"
            (dragstart)="dragStart($event, activity.id)"
            (dragend)="dock.dragging.set(null)"
          >
            <cv-icon [name]="activity.icon" />
          </button>
        }
      </div>
    }
  `,
})
export class ActivityBar {
  protected readonly dock = inject(DockService);
  readonly side = input.required<Side>();

  protected over: ZoneId | null = null;

  protected readonly sections = computed<Section[]>(() => {
    const homes = this.dock.state().homes;
    const buttons = (zone: ZoneId): Activity[] => ACTIVITIES.filter((activity) => homes[activity.id] === zone);
    return this.side() === 'left'
      ? [
          { zone: 'left', buttons: buttons('left') },
          { zone: 'bottom', buttons: buttons('bottom') },
        ]
      : [{ zone: 'right', buttons: buttons('right') }];
  });

  protected label(activity: Activity): string {
    return `${activity.label}${activity.key ? ` (${activity.key})` : ''} — ${activity.hint}`;
  }

  protected dragStart(event: DragEvent, panel: PanelId): void {
    event.dataTransfer?.setData('text/plain', panel);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    this.dock.dragging.set(panel);
  }

  protected allowDrop(event: DragEvent, zone: ZoneId): void {
    if (!this.dock.dragging()) return;
    event.preventDefault();
    this.over = zone;
  }

  protected drop(event: DragEvent, zone: ZoneId): void {
    const panel = this.dock.dragging();
    this.over = null;
    if (!panel) return;
    event.preventDefault();
    this.dock.dragging.set(null);
    this.dock.move(panel, zone);
  }
}

import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { LiveService } from '../../services/live.service';
import { SceneService } from '../../services/scene.service';
import { TabsService } from '../../services/tabs.service';

/** Editor-style strip of the open graphs: click to switch, × or middle click to close. */
@Component({
  selector: 'cv-tab-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .live-status {
      margin-left: auto;
      padding: 0 10px;
      align-self: center;
      white-space: nowrap;
    }
  `,
  template: `
    <nav class="tabs" role="tablist">
      @for (tab of tabs.tabs(); track tab.id) {
        <div
          class="tab"
          role="tab"
          [class.active]="tab.id === tabs.activeId()"
          [title]="tab.id"
          (click)="scene.activateTab(tab.id)"
          (auxclick)="closeOnMiddleClick($event, tab.id)"
        >
          <span class="tab-title">{{ tab.title }}</span>
          <button type="button" class="tab-close" title="Close" (click)="close($event, tab.id)">×</button>
        </div>
      } @empty {
        <span class="tab-empty muted">No graph open: pick one in the catalogue</span>
      }
      <span
        class="muted live-status"
        [title]="live.status() === 'live' ? 'Following the files on disk (revision ' + live.revision() + ')' : 'Not following the files on disk'"
      >
        {{ live.status() === 'live' ? '● live' : live.status() === 'connecting' ? '○ connecting' : '○ offline' }}
      </span>
    </nav>
  `,
})
export class TabBar {
  protected readonly tabs = inject(TabsService);
  protected readonly scene = inject(SceneService);
  protected readonly live = inject(LiveService);

  protected close(event: Event, id: string): void {
    event.stopPropagation();
    this.scene.closeTab(id);
  }

  protected closeOnMiddleClick(event: MouseEvent, id: string): void {
    if (event.button === 1) this.close(event, id);
  }
}

import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { LiveService } from '../../services/live.service';
import { SceneService } from '../../services/scene.service';
import { TabsService } from '../../services/tabs.service';

/** Editor-style strip of the open graphs: click to switch, × or middle click to close. */
@Component({
  selector: 'cv-tab-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .live {
      margin-left: auto;
      padding: 0 12px;
      align-self: center;
      white-space: nowrap;
      font-size: 0.78rem;
    }
    .live::before {
      content: '';
      display: inline-block;
      width: 0.55rem;
      height: 0.55rem;
      margin-right: 0.4rem;
      border: 1px solid var(--muted);
      border-radius: 50%;
    }
    .live.on {
      color: #5fd38d;
    }
    .live.on::before {
      border-color: #5fd38d;
      background: #5fd38d;
    }
    .live.wait::before {
      border-style: dashed;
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
      @if (tabs.tabs().length > 0) {
        <span class="live muted" [class.on]="live.status() === 'live'" [class.wait]="live.status() === 'connecting'" [title]="liveHint()">
          {{ live.status() === 'live' ? 'Live' : live.status() === 'connecting' ? 'Connecting…' : 'Static' }}
        </span>
      }
    </nav>
  `,
})
export class TabBar {
  protected readonly tabs = inject(TabsService);
  protected readonly scene = inject(SceneService);
  protected readonly live = inject(LiveService);

  protected readonly liveHint = computed(() => {
    switch (this.live.status()) {
      case 'live':
        return `Live: the server watches the code on disk and this graph follows it (revision ${this.live.revision()}).`;
      case 'connecting':
        return 'Connecting to the server to follow the code on disk…';
      default:
        return 'Static: this graph does not follow the code on disk (a local folder, or the server cannot be reached).';
    }
  });

  protected close(event: Event, id: string): void {
    event.stopPropagation();
    this.scene.closeTab(id);
  }

  protected closeOnMiddleClick(event: MouseEvent, id: string): void {
    if (event.button === 1) this.close(event, id);
  }
}

import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { DockService } from '../../shell/services/dock.service';
import { LayoutService } from '../../shell/services/layout.service';
import { LiveService } from '../../workspace/services/live.service';
import { PerformanceService } from '../services/performance.service';
import { ServerService } from '../../workspace/services/server.service';
import { StatsService } from '../../analysis/services/stats.service';
import { TabsService } from '../../workspace/services/tabs.service';

/** The thin bar along the bottom: what the view holds, how smoothly it is drawn, and the server it comes from. */
@Component({
  selector: 'cv-status-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex: 0 0 auto;
      align-items: center;
      gap: 1rem;
      height: 24px;
      padding: 0 12px;
      font-size: 0.74rem;
      white-space: nowrap;
      overflow: hidden;
      background: #1d2026;
      border-top: 1px solid var(--border);
    }
    .grow {
      flex: 1;
    }
    .figure strong {
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    .critical {
      color: #ff8a8a;
    }
    button.figure {
      padding: 0 0.4rem;
      height: 100%;
      border: 0;
      border-radius: 0;
      background: transparent;
    }
    button.figure:hover {
      background: rgba(255, 255, 255, 0.1);
    }
    .server::before {
      content: '';
      display: inline-block;
      width: 0.55rem;
      height: 0.55rem;
      margin-right: 0.4rem;
      border: 1px solid var(--muted);
      border-radius: 50%;
    }
    .server.on::before {
      border-color: #5fd38d;
      background: #5fd38d;
    }
    .server.wait::before {
      border-style: dashed;
    }
    .server.off::before {
      border-color: #ff8a8a;
      background: #ff8a8a;
    }
  `,
  template: `
    @if (tabs.tabs().length > 0) {
      <button type="button" class="figure" title="Statistics" (click)="layout.statsOpen.set(true)">
        <strong>{{ stats.nodes() }}</strong> / {{ stats.totalNodes() }} nodes · <strong>{{ stats.links() }}</strong> links · <strong>{{ stats.clusters() }}</strong> clusters
      </button>
      @if (stats.problems(); as problems) {
        <button type="button" class="figure" title="List the design problems found by the audit" (click)="dock.show('problems')">
          <strong class="critical">{{ problems.critical }}</strong> critical · <strong>{{ problems.high }}</strong> high
        </button>
      }
    } @else {
      <span class="muted">No graph open</span>
    }
    <span class="grow"></span>
    <span class="figure muted" title="Frames per second"><strong>{{ performance.fps() }}</strong> fps</span>
    <button type="button" class="figure server" [class.on]="server.status() === 'connected'" [class.wait]="server.status() === 'connecting'" [class.off]="server.status() === 'unreachable'" [title]="serverHint()" (click)="layout.serverOpen.set(true)">
      {{ serverLabel() }}
    </button>
  `,
})
export class StatusBar {
  protected readonly stats = inject(StatsService);
  protected readonly performance = inject(PerformanceService);
  protected readonly layout = inject(LayoutService);
  protected readonly dock = inject(DockService);
  protected readonly live = inject(LiveService);
  protected readonly tabs = inject(TabsService);
  protected readonly server = inject(ServerService);

  protected readonly serverLabel = computed(() => {
    switch (this.server.status()) {
      case 'connected':
        return 'Server';
      case 'connecting':
        return 'Connecting…';
      case 'unreachable':
        return 'Server offline';
      default:
        return 'Server';
    }
  });
  protected readonly serverHint = computed(() => {
    const server = `${this.server.url() || 'The default server'}: ${this.server.status()}. Click to change the server.`;
    return this.tabs.tabs().length > 0 ? `${server} ${this.liveNote()}` : server;
  });

  private liveNote(): string {
    switch (this.live.status()) {
      case 'live':
        return `This graph follows the code on disk (revision ${this.live.revision()}).`;
      case 'connecting':
        return 'Connecting to follow the code on disk…';
      default:
        return 'This graph does not follow the code on disk (a local folder, or the server cannot be reached).';
    }
  }
}

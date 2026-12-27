import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';

import { PerformanceService } from '../../scene/services/performance.service';
import { StatsService } from '../../services/stats.service';
import { Dialog } from '../../shared/ui/dialog';

/** The figures about the view, in full: what it holds, the design problems, and how smoothly it is drawn. */
@Component({
  selector: 'cv-stats-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Dialog],
  styles: `
    h4 {
      margin: 0.8rem 0 0.25rem;
      font-size: 0.72rem;
      font-weight: 600;
      opacity: 0.65;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .row {
      display: flex;
      justify-content: space-between;
      gap: 1rem;
      padding: 0.1rem 0;
    }
    .row span:last-child {
      font-variant-numeric: tabular-nums;
    }
    .kinds {
      opacity: 0.65;
      font-size: 0.85em;
    }
    .critical {
      color: #ff8a8a;
    }
  `,
  template: `
    <cv-dialog title="Statistics" (closed)="closed.emit()">
      <div style="--dialog-width: 420px">
        <h4>Graph{{ stats.projectName() ? ' · ' + stats.projectName() : '' }}</h4>
        <div class="row"><span>Nodes shown</span><span>{{ stats.nodes() }} of {{ stats.totalNodes() }}</span></div>
        <div class="kinds">{{ stats.nodeKinds() }}</div>
        <div class="row"><span>Links shown</span><span>{{ stats.links() }} of {{ stats.totalLinks() }}</span></div>
        <div class="kinds">{{ stats.linkKinds() }}</div>
        <div class="row"><span>Clusters</span><span>{{ stats.clusters() }}</span></div>

        @if (stats.problems(); as problems) {
          <h4>Design problems</h4>
          <div class="row"><span>Critical</span><span class="critical">{{ problems.critical }}</span></div>
          <div class="row"><span>High</span><span>{{ problems.high }}</span></div>
        }

        <h4>Performance</h4>
        <div class="row"><span>Frames per second</span><span>{{ performance.fps() }}</span></div>
        <div class="row"><span>Draw calls</span><span>{{ performance.drawCalls() }}</span></div>
        <div class="row"><span>Triangles</span><span>{{ performance.triangles() }}</span></div>
      </div>
    </cv-dialog>
  `,
})
export class StatsDialog {
  readonly closed = output<void>();

  protected readonly stats = inject(StatsService);
  protected readonly performance = inject(PerformanceService);
}

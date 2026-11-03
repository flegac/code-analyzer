import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import Stats from 'stats.js';

import { ClusterShellService } from '../../services/cluster-shell.service';
import { GraphService } from '../../services/graph.service';
import { PipelineService } from '../../services/pipeline.service';
import { ProblemService } from '../../services/problem.service';
import { ProjectService } from '../../services/project.service';
import { InfoIcon } from '../info/info-icon';

const REFRESH_MS = 500;
const BEST_KINDS = 6;

/** What the view holds, and how smoothly it is drawn: the whole of the figures, in one place. */
@Component({
  selector: 'cv-stats',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InfoIcon],
  styles: `
    :host {
      display: block;
      width: 15rem;
      font-size: 0.78rem;
    }
    header {
      display: flex;
      align-items: center;
      gap: 0.4rem;
    }
    header strong {
      flex: 1;
    }
    h4 {
      margin: 0.5rem 0 0.15rem;
      font-size: 0.7rem;
      font-weight: 600;
      opacity: 0.65;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .row {
      display: flex;
      justify-content: space-between;
      gap: 0.5rem;
    }
    .row span:last-child {
      font-variant-numeric: tabular-nums;
    }
    .kinds {
      margin-top: 0.1rem;
      opacity: 0.7;
    }
    .critical {
      color: #ff8a8a;
    }
  `,
  template: `
    <header>
      <strong>Statistics</strong>
      <cv-info heading="Statistics" text="What the view holds (nodes and links shown, out of those of the project), the clusters, the design problems found, and how smoothly the graph is drawn." />
      <button type="button" class="fold" [title]="folded() ? 'Show the statistics' : 'Hide the statistics'" (click)="folded.set(!folded())">{{ folded() ? '▴' : '▾' }}</button>
    </header>
    @if (!folded()) {
      <h4>Graph</h4>
      <div class="row"><span>Nodes shown</span><span>{{ nodes().length }} / {{ totalNodes() }}</span></div>
      <div class="kinds">{{ kinds() }}</div>
      <div class="row"><span>Links shown</span><span>{{ relations() }}</span></div>
      <div class="kinds">{{ edgeKinds() }}</div>
      <div class="row"><span>Clusters</span><span>{{ clusters.clusters().length }}</span></div>
      @if (problems(); as summary) {
        <div class="row"><span>Design problems</span><span><span class="critical">{{ summary.critical }} critical</span> · {{ summary.high }} high</span></div>
      }

      <h4>Performance</h4>
      <div #fps></div>
      <div class="row"><span>Draw calls</span><span>{{ drawing().calls }}</span></div>
      <div class="row"><span>Triangles</span><span>{{ drawing().triangles }}</span></div>
    }
  `,
})
export class StatsPanel {
  protected readonly graphs = inject(GraphService);
  protected readonly clusters = inject(ClusterShellService);
  private readonly pipeline = inject(PipelineService);
  private readonly projects = inject(ProjectService);
  private readonly audit = inject(ProblemService);
  private readonly fps = viewChild<ElementRef<HTMLElement>>('fps');

  protected readonly folded = signal(false);
  protected readonly drawing = signal({ calls: 0, triangles: 0 });

  protected readonly nodes = this.graphs.nodes;
  protected readonly totalNodes = computed(() => this.projects.project()?.graph.nodes.length ?? this.nodes().length);
  protected readonly relations = computed(() => this.graphs.links().filter((link) => link.label === 'relation').length);
  protected readonly kinds = computed(() => top(count(this.nodes().map((node) => node.read<string>('kind') ?? 'node'))));
  protected readonly edgeKinds = computed(() => top(count(this.graphs.links().filter((link) => link.label === 'relation').map((link) => link.kind ?? 'link'))));
  protected readonly problems = computed(() => {
    const byLevel = this.audit.report()?.summary.byLevel;
    return byLevel ? { critical: byLevel['critical'] ?? 0, high: byLevel['high'] ?? 0 } : null;
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    void this.pipeline;

    afterNextRender(() => {
      const stats = new Stats();
      stats.showPanel(0);
      Object.assign(stats.dom.style, { position: 'relative', top: 'unset', left: 'unset' });
      let shown: HTMLElement | null = null;
      let frame = requestAnimationFrame(function tick() {
        // the panel is drawn only while the statistics are unfolded: it is mounted where it is
        stats.update();
        frame = requestAnimationFrame(tick);
      });
      const timer = setInterval(() => {
        const host = this.fps()?.nativeElement ?? null;
        if (host && shown !== host) {
          host.appendChild(stats.dom);
          shown = host;
        }
        if (!host) shown = null;
        if (!this.graphs.ready()) return;
        const { render } = this.graphs.graph.renderer().info;
        this.drawing.set({ calls: render.calls, triangles: render.triangles });
      }, REFRESH_MS);
      destroyRef.onDestroy(() => {
        cancelAnimationFrame(frame);
        clearInterval(timer);
      });
    });
  }
}

function count(values: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

/** The commonest kinds with their number: `function 898 · method 409 · …`. */
function top(counts: ReadonlyMap<string, number>): string {
  const sorted = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const shown = sorted.slice(0, BEST_KINDS).map(([kind, number]) => `${kind} ${number}`);
  return sorted.length > BEST_KINDS ? `${shown.join(' · ')} · …` : shown.join(' · ');
}

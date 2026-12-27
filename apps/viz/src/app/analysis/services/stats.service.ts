import { Injectable, computed, inject } from '@angular/core';

import { ClusterShellService } from '../../layout/clusters/services/cluster-shell.service';
import { GraphService } from '../../graph/services/graph.service';
import { ProblemService } from './problem.service';
import { ProjectService } from '../../workspace/services/project.service';

const BEST_KINDS = 6;

/** The figures about what the view holds: counted once, for the status bar and for the statistics. */
@Injectable({ providedIn: 'root' })
export class StatsService {
  private readonly graphs = inject(GraphService);
  private readonly clusterList = inject(ClusterShellService);
  private readonly projects = inject(ProjectService);
  private readonly audit = inject(ProblemService);

  readonly projectName = computed(() => this.projects.project()?.graph.meta.name ?? '');
  readonly nodes = computed(() => this.graphs.nodes().length);
  readonly totalNodes = computed(() => this.projects.project()?.graph.nodes.length ?? this.nodes());
  private readonly relationLinks = computed(() => this.graphs.links().filter((link) => link.label === 'relation'));
  readonly links = computed(() => this.relationLinks().length);
  readonly totalLinks = computed(() => this.projects.project()?.graph.edges.length ?? this.links());
  readonly clusters = computed(() => this.clusterList.clusters().length);
  readonly nodeKinds = computed(() => top(count(this.graphs.nodes().map((node) => node.read<string>('kind') ?? 'node'))));
  readonly linkKinds = computed(() => top(count(this.relationLinks().map((link) => link.kind ?? 'link'))));
  readonly problems = computed(() => {
    const byLevel = this.audit.report()?.summary.byLevel;
    return byLevel ? { critical: byLevel['critical'] ?? 0, high: byLevel['high'] ?? 0 } : null;
  });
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

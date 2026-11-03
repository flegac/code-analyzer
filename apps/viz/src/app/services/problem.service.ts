import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';

import { NOTION_LABELS, type NotionId, type NodeVerdict, ProblemIndex, type ProblemReport, isNotionId } from '../core/problems/report';
import { ApiService } from './api.service';
import { FilterCatalogService } from './filter-catalog.service';
import { ProjectService } from './project.service';

export type ProblemStatus = 'idle' | 'loading' | 'ready' | 'unavailable';

/**
 * The design problems of the project, as the audit of its graph reports them (the parser does the measuring: the viewer
 * asks for the report and shows it). Loaded only while something needs it: the colours, or the table of problems.
 */
@Injectable({ providedIn: 'root' })
export class ProblemService {
  private readonly api = inject(ApiService);
  private readonly projects = inject(ProjectService);
  private readonly filters = inject(FilterCatalogService);

  /** Whether the graph is coloured by its problems. */
  readonly enabled = signal(false);
  /** The reading to judge by when it is not the one of the filter; null follows the filter. */
  readonly chosen = signal<NotionId | null>(null);
  /** How many views need the report right now, besides the colours. */
  private readonly needing = signal(0);

  readonly notionId = computed<NotionId>(() => {
    const chosen = this.chosen();
    if (chosen !== null) return chosen;
    const applied = this.filters.applied();
    return isNotionId(applied) ? applied : 'data-oriented';
  });
  readonly notionLabel = computed(() => NOTION_LABELS[this.notionId()]);

  readonly status = signal<ProblemStatus>('idle');
  readonly message = signal('');
  private readonly loaded = signal<ProblemReport | null>(null);
  readonly index = computed(() => {
    const report = this.loaded();
    return report ? new ProblemIndex(report) : null;
  });
  /** What the audit says of the project now, whether or not the colours are on. */
  readonly report = computed(() => this.index()?.report ?? null);

  private readonly active = computed(() => this.enabled() || this.needing() > 0);
  private requested = '';

  constructor() {
    effect(() => {
      const active = this.active();
      const notion = this.notionId();
      const project = this.projects.project();
      untracked(() => (active && project ? void this.load(project.name, notion) : undefined));
    });
  }

  /** A view that shows the report asks for it while it is open; the result is the way to say it is closed. */
  require(): () => void {
    this.needing.update((count) => count + 1);
    return () => this.needing.update((count) => count - 1);
  }

  nodeVerdict(id: string): NodeVerdict | undefined {
    return this.enabled() ? this.index()?.verdictOf(id) : undefined;
  }

  nodeWeight(id: string): number {
    return this.index()?.nodeWeight(id) ?? 0;
  }

  linkWeight(source: string, target: string): number {
    return this.index()?.linkWeight(source, target) ?? 0;
  }

  private async load(name: string, notion: NotionId): Promise<void> {
    const key = `${name}|${notion}|${this.projects.project()?.graph.nodes.length ?? 0}`;
    if (key === this.requested && this.status() !== 'unavailable') return;
    this.requested = key;
    this.status.set('loading');
    try {
      const report = await this.api.problems(name, notion);
      if (this.requested !== key) return;
      this.loaded.set(report);
      this.status.set('ready');
      this.message.set('');
    } catch {
      if (this.requested !== key) return;
      this.loaded.set(null);
      this.status.set('unavailable');
      this.message.set('The audit comes from the code-parser server: it is not available for this project.');
    }
  }
}

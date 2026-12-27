import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';

import { DATA_MODEL_LENSES, LENS_LABELS, type LensId, type NodeVerdict, ProblemIndex, type ProblemReport, isLensId } from '../operations/report';
import { restrictReport } from '../operations/restrict';
import { ApiService } from '../../workspace/services/api.service';
import { FilterCatalogService } from '../../views/services/filter-catalog.service';
import { HighlightService } from './highlight.service';
import { ProjectService } from '../../workspace/services/project.service';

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
  private readonly highlight = inject(HighlightService);

  /** Whether the graph is coloured by a highlight, a problem of the audit or a metric. */
  readonly enabled = computed(() => this.highlight.current() !== null);
  /** Whether the links take a colour of the highlight too. */
  readonly coloursLinks = computed(() => this.enabled());
  /** Whether the arrows between clusters tell the way of the uses: only for the problems of the audit. */
  readonly judgesDirections = computed(() => this.highlight.audit() !== null);
  /** Whether the colour of a link between clusters tells the way it goes: not for a data model, whose links are judged by its own rules. */
  readonly judgesWays = computed(() => {
    const audit = this.highlight.audit();
    return audit !== null && !DATA_MODEL_LENSES.includes(audit.lens);
  });
  /** The reading to judge by when it is not the one of the filter; null follows the filter. */
  readonly chosen = signal<LensId | null>(null);
  /** How many views need the report right now, besides the colours. */
  private readonly needing = signal(0);

  readonly lensId = computed<LensId>(() => {
    const highlighted = this.highlight.audit();
    if (highlighted !== null) return highlighted.lens;
    const chosen = this.chosen();
    if (chosen !== null) return chosen;
    const applied = this.filters.applied();
    return isLensId(applied) ? applied : 'structure';
  });
  readonly lensLabel = computed(() => LENS_LABELS[this.lensId()]);

  readonly status = signal<ProblemStatus>('idle');
  readonly message = signal('');
  private readonly loaded = signal<ProblemReport | null>(null);
  /** The whole report of the reading: the table of problems and the details of a node. */
  readonly index = computed(() => {
    const report = this.loaded();
    return report ? new ProblemIndex(report) : null;
  });
  /** The report as the highlight sees it: only its rules. */
  private readonly highlighted = computed(() => {
    const report = this.loaded();
    const audit = this.highlight.audit();
    return report && audit ? new ProblemIndex(restrictReport(report, audit.codes)) : null;
  });
  /** What the audit says of the project now, whether or not the colours are on. */
  readonly report = computed(() => this.index()?.report ?? null);

  private readonly active = computed(() => this.judgesDirections() || this.needing() > 0);
  private requested = '';

  constructor() {
    effect(() => {
      const active = this.active();
      const lens = this.lensId();
      const project = this.projects.project();
      untracked(() => (active && project ? void this.load(project.name, lens) : undefined));
    });
  }

  /** A view that shows the report asks for it while it is open; the result is the way to say it is closed. */
  require(): () => void {
    this.needing.update((count) => count + 1);
    return () => this.needing.update((count) => count - 1);
  }

  nodeVerdict(id: string): NodeVerdict | undefined {
    const text = this.highlight.metricText(id);
    if (text !== undefined) return { weight: this.highlight.metricWeight(id) ?? 0, findings: [], note: text };
    return this.highlighted()?.verdictOf(id);
  }

  /** 0.0 (correct) to 1.0 (a problem); null for what the highlight says nothing about. */
  nodeWeight(id: string): number | null {
    if (this.highlight.metric()) return this.highlight.metricWeight(id);
    return this.highlighted()?.nodeWeight(id) ?? 0;
  }

  /** A link weighs what the worst of its ends does, under a metric. */
  linkWeight(source: string, target: string): number {
    if (this.highlight.metric()) return Math.max(this.highlight.metricWeight(source) ?? 0, this.highlight.metricWeight(target) ?? 0);
    return this.highlighted()?.linkWeight(source, target) ?? 0;
  }

  private async load(name: string, lens: LensId): Promise<void> {
    const key = `${name}|${lens}|${this.projects.project()?.graph.nodes.length ?? 0}`;
    if (key === this.requested && this.status() !== 'unavailable') return;
    this.requested = key;
    this.status.set('loading');
    try {
      const report = await this.api.problems(name, lens);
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

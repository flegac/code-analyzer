import { Injectable, computed, inject, signal } from '@angular/core';

import { type Highlight, highlightById, highlightFits } from '../core/highlights/highlight';
import { type MeasuredNodes, measureGraph } from '../core/highlights/measures';
import { ProjectService } from './project.service';

export const NO_HIGHLIGHT = 'none';

/**
 * The aspect of the code the colours point at: a kind of problem found by the audit, or a figure measured on the graph.
 * It is independent of the view, which only decides where the nodes stand.
 */
@Injectable({ providedIn: 'root' })
export class HighlightService {
  private readonly projects = inject(ProjectService);

  readonly currentId = signal(NO_HIGHLIGHT);
  /** The highlight chosen, none when it is not made for the project shown (code, or a data model). */
  readonly current = computed<Highlight | null>(() => {
    const highlight = highlightById(this.currentId());
    return highlight && highlightFits(highlight, this.projects.domain()) ? highlight : null;
  });

  /** The rules of the audit the colours show, none when the highlight is a metric or there is none. */
  readonly audit = computed(() => {
    const measure = this.current()?.measure;
    return measure?.kind === 'audit' ? measure : null;
  });

  /** What the metric of the highlight says of the nodes; changes with the project and the highlight. */
  readonly measured = computed<MeasuredNodes | null>(() => {
    const measure = this.current()?.measure;
    const project = this.projects.project();
    return measure?.kind === 'metric' && project ? measureGraph(measure.metric, project.graph) : null;
  });

  /** Whether a metric colours the nodes. */
  readonly metric = computed(() => this.measured() !== null);

  /** The weight a metric gives a node, null when it does not apply to it. */
  metricWeight(id: string): number | null {
    return this.measured()?.get(id)?.weight ?? null;
  }

  metricText(id: string): string | undefined {
    return this.measured()?.get(id)?.text;
  }

  choose(id: string): void {
    this.currentId.set(highlightById(id) ? id : NO_HIGHLIGHT);
  }
}

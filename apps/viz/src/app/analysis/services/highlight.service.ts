import { Injectable, computed, inject, signal } from '@angular/core';

import { sourceFilesOf } from '../../architecture/operations/sources';
import { type Divergence, type Member, divergenceOf } from '../operations/divergence';
import { type Highlight, highlightById, highlightFits } from '../operations/highlight';
import { type MeasuredNodes, measureGraph } from '../operations/measures';
import { GraphService } from '../../graph/services/graph.service';
import { PipelineService } from '../../views/services/pipeline.service';
import { ProjectService } from '../../workspace/services/project.service';

export const NO_HIGHLIGHT = 'none';

/**
 * The aspect of the code the colours point at: a kind of problem found by the audit, or a figure measured on the graph.
 * It is independent of the view, which only decides where the nodes stand.
 */
@Injectable({ providedIn: 'root' })
export class HighlightService {
  private readonly projects = inject(ProjectService);
  private readonly pipeline = inject(PipelineService);
  private readonly graphs = inject(GraphService);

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

  /** The folders against the usage groups; null when not asked, or when the view makes no groups. */
  readonly divergence = computed<Divergence | null>(() => {
    if (this.current()?.measure.kind !== 'divergence') return null;
    const [scoped, shown] = [this.pipeline.scoped(), this.pipeline.result()?.graph];
    if (!scoped || !shown) return null;
    const { fileOf } = sourceFilesOf(scoped, this.pipeline.testIds());
    // only what is drawn is compared: a type no use reaches has no place on the screen to go to
    const drawn = new Set(this.graphs.nodes().map((node) => node.id));
    const members = shown.nodes.flatMap((node): Member[] => {
      if (!drawn.has(node.id)) return [];
      const group = node.attrs?.['subcluster'] ?? node.attrs?.['cluster'];
      const file = fileOf(node.id);
      return typeof group === 'string' && file ? [{ id: node.id, name: node.name ?? node.id, file, group, project: String(node.attrs?.['project'] ?? '') }] : [];
    });
    return members.length > 0 ? divergenceOf(members) : null;
  });

  /** What the metric of the highlight says of the nodes; changes with the project and the highlight. */
  readonly measured = computed<MeasuredNodes | null>(() => {
    const measure = this.current()?.measure;
    if (measure?.kind === 'divergence') return this.divergence()?.nodes ?? new Map();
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

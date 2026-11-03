import { Injectable, computed, inject, signal } from '@angular/core';

import { evaluate } from '../core/problems/evaluate';
import { NOTIONS, isNotionId } from '../core/problems/notions';
import type { NotionId, Verdict } from '../core/problems/problem';
import { linkId } from '../core/problems/problem';
import { FilterCatalogService } from './filter-catalog.service';
import { PipelineService } from './pipeline.service';

/** Weighs every node and link of the view from 0 (correct) to 1 (a design problem), by the rules of the reading in use. */
@Injectable({ providedIn: 'root' })
export class ProblemService {
  private readonly pipeline = inject(PipelineService);
  private readonly filters = inject(FilterCatalogService);

  /** Whether the graph is coloured by its problems. */
  readonly enabled = signal(false);
  /** The reading to judge by when it is not the one of the filter; null follows the filter. */
  readonly chosen = signal<NotionId | null>(null);

  /** The reading in use: the chosen one, else the one of the filter, else the data oriented one. */
  readonly notionId = computed<NotionId>(() => {
    const chosen = this.chosen();
    if (chosen !== null) return chosen;
    const applied = this.filters.applied();
    return isNotionId(applied) ? applied : 'data-oriented';
  });

  readonly notion = computed(() => NOTIONS[this.notionId()]);

  /** Worked out only while the colours are on (or the dialog open), and again when the graph or the reading changes. */
  readonly report = computed(() => {
    if (!this.enabled()) return null;
    const graph = this.pipeline.result()?.graph;
    return graph ? evaluate(graph, this.notionId()) : null;
  });

  nodeVerdict(id: string): Verdict | undefined {
    return this.report()?.nodes.get(id);
  }

  nodeWeight(id: string): number {
    return this.nodeVerdict(id)?.weight ?? 0;
  }

  linkWeight(source: string, target: string): number {
    return this.report()?.links.get(linkId(source, target))?.weight ?? 0;
  }
}

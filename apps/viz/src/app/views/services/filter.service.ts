import { Injectable, computed, inject, linkedSignal } from '@angular/core';

import { defaultSelection } from '../../graph/model/code-graph';
import { GraphFilter } from '../../graph/operations/graph-filter';
import { DATABASE } from '../../graph/model/domain';
import { GraphModel } from '../../graph/model/graph.model';
import type { Project } from '../../graph/model/project';
import { PipelineService } from './pipeline.service';
import { ProjectService } from '../../workspace/services/project.service';

/** The relation actually displayed: the output of the pipeline, minus the nodes unticked by hand. */
@Injectable({ providedIn: 'root' })
export class FilterService {
  private readonly projects = inject(ProjectService);
  private readonly pipeline = inject(PipelineService);

  /** Nodes unticked in the filter tree. */
  readonly forbidden = linkedSignal<Project | null, ReadonlySet<string>>({
    source: this.projects.project,
    computation: () => new Set(),
  });

  /** Relation after the pipeline, ignoring unticked nodes: what the filter tree displays. */
  readonly candidates = computed(() => this.build(new Set()));

  /** Relation actually displayed. */
  readonly relation = computed(() => this.build(this.withoutTests(this.forbidden())));

  /**
   * The containment tree of what is displayed. A data model has none to draw: its schemas would be nodes amid their
   * tables, named like clusters, where the boxes of the layers and the clusters of the hubs already group them.
   */
  readonly hierarchy = computed(() => {
    const relation = this.relation();
    if (!relation) return null;
    if (this.projects.domain() === DATABASE) return new GraphModel('hierarchy', Object.fromEntries(relation.nodes.map((id) => [id, []])));
    return GraphModel.hierarchy(relation);
  });

  /** The nodes unticked by hand, and the tests when the view leaves them out. */
  private withoutTests(forbidden: ReadonlySet<string>): ReadonlySet<string> {
    return this.pipeline.hideTests() ? new Set([...forbidden, ...this.pipeline.testIds()]) : forbidden;
  }

  setForbidden(nodes: Iterable<string>): void {
    this.forbidden.set(new Set(nodes));
  }

  private build(forbidden: ReadonlySet<string>): GraphModel | null {
    const output = this.pipeline.output();
    if (!output) return null;

    const { adjacency, kinds, counts } = output.select(defaultSelection(output.graph, { name: 'all' }));
    const visible = new GraphFilter(null, forbidden).apply(adjacency);
    return new GraphModel('relation', visible, kinds, counts);
  }
}

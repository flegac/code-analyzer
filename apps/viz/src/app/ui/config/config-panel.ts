import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { KeyValuePipe } from '@angular/common';

import { EDGE_KINDS, NODE_KINDS, type EdgeKind, type NodeKind, kindCounts } from '../../core/graph/code-graph';
import { type RuleKind, FilterService } from '../../services/filter.service';
import { ProjectService } from '../../services/project.service';
import { CheckField } from '../fields/check-field';

@Component({
  selector: 'cv-config-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, KeyValuePipe],
  template: `
    @if (kinds(); as shown) {
      <section class="card">
        <h4>Views</h4>
        <div class="tags">
          @for (view of shown.views; track view.name) {
            <button type="button" class="tag" (click)="filter.applyView(view)">{{ view.name }}</button>
          }
          <button type="button" class="tag" (click)="filter.applyView(null)">all</button>
        </div>
        <h4>Edges</h4>
        @for (kind of shown.edges; track kind.id) {
          <cv-check [label]="kind.label" [checked]="filter.edgeKinds().has(kind.id)" (checkedChange)="filter.toggleEdgeKind(kind.id, $event)" />
        }
        <cv-check label="Heuristic edges (matched by name)" [checked]="filter.heuristic()" (checkedChange)="filter.heuristic.set($event)" />
        <h4>Nodes</h4>
        @for (kind of shown.nodes; track kind.id) {
          <cv-check [label]="kind.label" [checked]="filter.nodeKinds().has(kind.id)" (checkedChange)="filter.toggleNodeKind(kind.id, $event)" />
        }
      </section>
    }
    @for (section of sections; track section.kind) {
      <section class="card">
        <h4>{{ section.title }}</h4>
        @for (pattern of filter.rules()[section.kind]; track pattern) {
          <cv-check [label]="pattern" [checked]="filter.isRuleEnabled(section.kind, pattern)" (checkedChange)="filter.setRuleEnabled(section.kind, pattern, $event)" />
        } @empty {
          <p class="muted">none</p>
        }
      </section>
    }
    <section class="card">
      <h4>Groups</h4>
      @for (group of filter.rules().groups | keyvalue; track group.key) {
        <div class="group">
          <strong>{{ group.key }}</strong>
          <div class="tags">
            @for (pattern of group.value; track pattern) {
              <span class="tag">{{ pattern }}</span>
            }
          </div>
        </div>
      } @empty {
        <p class="muted">none</p>
      }
    </section>
  `,
})
export class ConfigPanel {
  protected readonly filter = inject(FilterService);
  private readonly projects = inject(ProjectService);

  /** Kinds present in the graph, with their counts; legacy graphs only have one edge kind and are left out. */
  protected readonly kinds = computed(() => {
    const graph = this.projects.project()?.graph;
    if (!graph) return null;
    const counts = kindCounts(graph);
    const labelled = <T extends string>(all: readonly T[], found: Map<T, number>) =>
      all.filter((id) => found.has(id)).map((id) => ({ id, label: `${id} (${found.get(id)})` }));
    const edges = labelled<EdgeKind>(EDGE_KINDS, counts.edges).filter((kind) => kind.id !== 'contains');
    return edges.length > 1 ? { views: graph.views ?? [], edges, nodes: labelled<NodeKind>(NODE_KINDS, counts.nodes) } : null;
  });
  protected readonly sections: { kind: RuleKind; title: string }[] = [
    { kind: 'selected', title: 'Selected' },
    { kind: 'excluded', title: 'Excluded' },
  ];
}

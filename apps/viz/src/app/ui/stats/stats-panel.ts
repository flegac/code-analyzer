import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { GraphService } from '../../services/graph.service';

@Component({
  selector: 'cv-stats',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <strong>Graph stats</strong>
    <div>Nodes: {{ graphs.nodes().length }}</div>
    <div>Links: {{ graphs.links().length }}</div>
  `,
})
export class StatsPanel {
  protected readonly graphs = inject(GraphService);
}

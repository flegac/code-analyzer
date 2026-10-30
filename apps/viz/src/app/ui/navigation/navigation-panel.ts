import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { CameraService } from '../../services/camera.service';
import { GraphService } from '../../services/graph.service';

interface Crumb {
  label: string;
  /** Id of the node this crumb stands for. */
  target: string;
}

/** Last dotted segment, without the `module::` prefix. */
const shortName = (id: string) => (id.split('::').pop() ?? id).split('.').pop() ?? id;

@Component({
  selector: 'cv-navigation',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="nav-title">
      <strong>Navigation</strong>
      @for (crumb of breadcrumb(); track crumb.target) {
        <button type="button" class="tag" (click)="go(crumb.target)">{{ crumb.label }}</button>
      }
    </div>
    <div class="nav-columns">
      <div>
        <h5>Incoming</h5>
        @for (id of incoming(); track id) {
          <button type="button" class="tag incoming" [title]="id" (click)="go(id)">{{ short(id) }}</button>
        }
      </div>
      <div>
        <h5>Outgoing</h5>
        @for (id of outgoing(); track id) {
          <button type="button" class="tag outgoing" [title]="id" (click)="go(id)">{{ short(id) }}</button>
        }
      </div>
    </div>
  `,
})
export class NavigationPanel {
  private readonly graphs = inject(GraphService);
  private readonly camera = inject(CameraService);

  protected readonly short = shortName;
  protected readonly incoming = computed(() => this.graphs.selected()?.readList('relation.in') ?? []);
  protected readonly outgoing = computed(() => this.graphs.selected()?.readList('relation.out') ?? []);

  protected readonly breadcrumb = computed<Crumb[]>(() => {
    const id = this.graphs.selected()?.id;
    if (!id) return [];

    const parts = id.split('::');
    const tail = parts.pop() ?? id;
    const prefix = parts.join('::');
    const segments = tail.split('.');
    return segments.map((label, index) => {
      const path = segments.slice(0, index + 1).join('.');
      return { label, target: prefix ? `${prefix}::${path}` : path };
    });
  });

  protected go(id: string): void {
    const node = this.graphs.findNode(id);
    if (!node) return;
    this.camera.focusOn(node);
    this.graphs.select(node);
  }
}

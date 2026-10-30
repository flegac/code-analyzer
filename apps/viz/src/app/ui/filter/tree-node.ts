import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';

import { FilterService } from '../../services/filter.service';
import { CheckField } from '../fields/check-field';
import { type TreeNode, nodeIds } from './tree';

@Component({
  selector: 'cv-tree-node',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField],
  template: `
    @if (node().children.length > 0) {
      <details [open]="depth() === 0">
        <summary>
          <cv-check [label]="node().label" [checked]="state() === 'all'" [indeterminate]="state() === 'some'" (checkedChange)="toggle($event)" />
        </summary>
        <div class="tree-children">
          @for (child of node().children; track child.path) {
            <cv-tree-node [node]="child" [depth]="depth() + 1" />
          }
        </div>
      </details>
    } @else {
      <cv-check [label]="node().label" [checked]="state() === 'all'" (checkedChange)="toggle($event)" />
    }
  `,
})
export class TreeNodeView {
  private readonly filter = inject(FilterService);

  readonly node = input.required<TreeNode>();
  readonly depth = input(0);

  private readonly ids = computed(() => nodeIds(this.node()));

  protected readonly state = computed<'all' | 'some' | 'none'>(() => {
    const forbidden = this.filter.forbidden();
    const ids = this.ids();
    const hidden = ids.filter((id) => forbidden.has(id)).length;
    if (hidden === 0) return 'all';
    return hidden === ids.length ? 'none' : 'some';
  });

  protected toggle(checked: boolean): void {
    const forbidden = new Set(this.filter.forbidden());
    for (const id of this.ids()) {
      if (checked) forbidden.delete(id);
      else forbidden.add(id);
    }
    this.filter.setForbidden(forbidden);
  }
}

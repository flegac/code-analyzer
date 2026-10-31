import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { FilterService } from '../../services/filter.service';
import { buildTree } from './tree';
import { TreeNodeView } from './tree-node';

@Component({
  selector: 'cv-filter-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TreeNodeView],
  template: `
    @for (root of tree(); track root.path) {
      <cv-tree-node [node]="root" />
    }
  `,
})
export class FilterPanel {
  protected readonly filter = inject(FilterService);
  protected readonly tree = computed(() => buildTree(this.filter.candidates()?.nodes ?? []));
}

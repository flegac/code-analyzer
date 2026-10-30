import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { FilterService } from '../../services/filter.service';
import { SliderField } from '../fields/slider-field';
import { buildTree } from './tree';
import { TreeNodeView } from './tree-node';

@Component({
  selector: 'cv-filter-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SliderField, TreeNodeView],
  template: `
    <h3>Filter</h3>
    <cv-slider label="By depth" [min]="1" [max]="10" [step]="1" [value]="filter.pruneLevel()" [live]="false" (valueChange)="filter.pruneLevel.set($event)" />
    @for (root of tree(); track root.path) {
      <cv-tree-node [node]="root" />
    }
  `,
})
export class FilterPanel {
  protected readonly filter = inject(FilterService);
  protected readonly tree = computed(() => buildTree(this.filter.candidates()?.nodes ?? []));
}

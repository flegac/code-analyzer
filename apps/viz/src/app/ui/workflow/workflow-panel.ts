import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { LayoutService } from '../../services/layout.service';
import { CatalogPanel } from '../catalog/catalog-panel';
import { DisplayPanel } from '../display/display-panel';
import { EditorPanel } from '../editor/editor-panel';
import { FilterStage } from '../filter/filter-stage';
import { LayoutPanel } from '../layout/layout-panel';
import { LayoutsPanel } from '../layouts/layouts-panel';
import { RelationsPanel } from '../relations/relations-panel';

/** The panel of the workflow stage chosen in the breadcrumb. */
@Component({
  selector: 'cv-workflow-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CatalogPanel, DisplayPanel, EditorPanel, FilterStage, LayoutPanel, LayoutsPanel, RelationsPanel],
  template: `
    @switch (layout.sidePanel()) {
      @case ('catalog') {
        <cv-catalog-panel />
      }
      @case ('layouts') {
        <cv-layouts-panel />
      }
      @case ('relations') {
        <cv-relations-panel />
      }
      @case ('filter') {
        <cv-filter-stage />
      }
      @case ('layout') {
        <cv-layout-panel />
      }
      @case ('display') {
        <cv-display-panel />
      }
      @case ('editor') {
        <cv-editor-panel />
      }
    }
  `,
})
export class WorkflowPanel {
  protected readonly layout = inject(LayoutService);
}

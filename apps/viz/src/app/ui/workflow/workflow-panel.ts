import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { LayoutService } from '../../services/layout.service';
import { CatalogPanel } from '../catalog/catalog-panel';
import { DisplayPanel } from '../display/display-panel';
import { EditorPanel } from '../editor/editor-panel';
import { FilterStage } from '../filter/filter-stage';
import { LayoutsPanel } from '../layouts/layouts-panel';

/** The panel of the workflow stage chosen in the breadcrumb. */
@Component({
  selector: 'cv-workflow-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CatalogPanel, DisplayPanel, EditorPanel, FilterStage, LayoutsPanel],
  template: `
    @switch (layout.sidePanel()) {
      @case ('catalog') {
        <cv-catalog-panel />
      }
      @case ('layouts') {
        <cv-layouts-panel />
      }
      @case ('filter') {
        <cv-filter-stage />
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

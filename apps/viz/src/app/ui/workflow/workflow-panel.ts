import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { LayoutService, type SidePanel } from '../../services/layout.service';
import { CatalogPanel } from '../catalog/catalog-panel';
import { DisplayPanel } from '../display/display-panel';
import { EditorPanel } from '../editor/editor-panel';
import { PipelinePanel } from '../pipeline/pipeline-panel';

interface Step {
  id: SidePanel;
  label: string;
}

/** The workflow in four stages: pick a graph, transform it, choose how it is drawn, edit its code. */
@Component({
  selector: 'cv-workflow-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CatalogPanel, DisplayPanel, EditorPanel, PipelinePanel],
  template: `
    <nav class="steps">
      @for (step of steps; track step.id; let index = $index) {
        <button type="button" [class.active]="layout.sidePanel() === step.id" (click)="layout.sidePanel.set(step.id)">
          <span class="step-number">{{ index + 1 }}</span>{{ step.label }}
        </button>
      }
    </nav>
    @switch (layout.sidePanel()) {
      @case ('catalog') {
        <cv-catalog-panel />
      }
      @case ('pipeline') {
        <cv-pipeline-panel />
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
  protected readonly steps: readonly Step[] = [
    { id: 'catalog', label: 'Catalogue' },
    { id: 'pipeline', label: 'Pipeline' },
    { id: 'display', label: 'Display' },
    { id: 'editor', label: 'Editor' },
  ];
}

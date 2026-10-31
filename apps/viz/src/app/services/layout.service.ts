import { Injectable, signal } from '@angular/core';

/** The stages of the workflow; each one opens its panel on the left. */
export type SidePanel = 'catalog' | 'layouts' | 'filter' | 'display' | 'editor';

export interface WorkflowStep {
  id: SidePanel;
  label: string;
  /** Keyboard shortcut (AZERTY top row). */
  key: string;
  hint: string;
}

/** In the order of the breadcrumb. */
export const WORKFLOW_STEPS: readonly WorkflowStep[] = [
  { id: 'catalog', label: 'Catalogue', key: '(', hint: 'Pick a project, or parse a code base' },
  { id: 'layouts', label: 'Layouts', key: 'é', hint: 'Pick how the code is read and placed: relations, placement. Edit it in detail, or save the current view' },
  { id: 'filter', label: 'Filter', key: '"', hint: 'Select the nodes and links to keep among the active relations' },
  { id: 'display', label: 'Display', key: "'", hint: 'Pick a look: colours, shapes, sizes, labels, links. Edit it in detail' },
  { id: 'editor', label: 'Editor', key: '-', hint: 'Read and edit the code of the selected node' },
];

@Injectable({ providedIn: 'root' })
export class LayoutService {
  readonly sidePanel = signal<SidePanel | null>('catalog');
  readonly tableVisible = signal(false);
  readonly debugVisible = signal(false);

  toggleSidePanel(panel: SidePanel): void {
    this.sidePanel.update((current) => (current === panel ? null : panel));
  }

  toggleTable(): void {
    this.tableVisible.update((visible) => !visible);
  }

  toggleDebug(): void {
    this.debugVisible.update((visible) => !visible);
  }
}

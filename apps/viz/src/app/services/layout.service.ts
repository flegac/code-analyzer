import { Injectable, signal } from '@angular/core';

/** The stages of the workflow; each one opens its panel on the left. */
export type SidePanel = 'catalog' | 'layouts' | 'relations' | 'filter' | 'layout' | 'display' | 'editor';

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
  { id: 'layouts', label: 'Layouts', key: 'ç', hint: 'Reload a saved configuration of the view, or save the current one' },
  { id: 'relations', label: 'Relations', key: 'é', hint: 'Choose the relations of the graph: hierarchy, usage, the kinds of objects' },
  { id: 'filter', label: 'Filter', key: '"', hint: 'Select the nodes and links to keep among the active relations' },
  { id: 'layout', label: 'Placement', key: "'", hint: 'How the nodes are placed: main algorithm and its parameters' },
  { id: 'display', label: 'Display', key: '-', hint: 'How nodes, links and labels look' },
  { id: 'editor', label: 'Editor', key: 'è', hint: 'Read and edit the code of the selected node' },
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

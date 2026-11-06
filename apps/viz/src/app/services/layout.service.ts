import { Injectable, signal } from '@angular/core';

import type { IconName } from '../core/util/icon-paths';

/** The panels of the side bar; each one opens on the left. */
export type SidePanel = 'catalog' | 'layouts' | 'filter' | 'style' | 'code';

export interface Activity {
  id: SidePanel;
  label: string;
  icon: IconName;
  /** Keyboard shortcut (AZERTY top row). */
  key: string;
  hint: string;
}

/** In the order of the activity bar. */
export const ACTIVITIES: readonly Activity[] = [
  { id: 'catalog', label: 'Catalogue', icon: 'folder', key: '(', hint: 'Pick a project, or parse a code base' },
  { id: 'layouts', label: 'Placement', icon: 'layout', key: 'é', hint: 'Where the nodes and the clusters stand in 3D' },
  { id: 'filter', label: 'Filter', icon: 'filter', key: '"', hint: 'What is shown: nodes, links, labels' },
  { id: 'style', label: 'Style', icon: 'eye', key: "'", hint: 'The look: colours, shapes, sizes, labels, links' },
  { id: 'code', label: 'Code', icon: 'code', key: '-', hint: 'Read the code of the selected node, in its file' },
];

@Injectable({ providedIn: 'root' })
export class LayoutService {
  readonly sidePanel = signal<SidePanel | null>(null);
  readonly tableVisible = signal(false);
  /** The table of the design problems, heaviest first. */
  readonly problemsTableVisible = signal(false);
  /** The popup with the figures about the view. */
  readonly statsOpen = signal(false);
  readonly clustersVisible = signal(true);
  /** The popup to parse a code base. */
  readonly parseOpen = signal(false);
  /** The popup to choose the address of the server. */
  readonly serverOpen = signal(false);
  /** What the parse popup reads: a folder of the machine or a git repository the server downloads. */
  readonly parseSource = signal<'folder' | 'git'>('folder');
  /** Height of the table dock, in pixels. */
  readonly tableHeight = signal(320);

  toggleSidePanel(panel: SidePanel): void {
    this.sidePanel.update((current) => (current === panel ? null : panel));
  }

  openPanel(panel: SidePanel): void {
    this.sidePanel.set(panel);
  }

  toggleProblemsTable(): void {
    this.problemsTableVisible.update((visible) => !visible);
  }

  toggleTable(): void {
    this.tableVisible.update((visible) => !visible);
  }

  toggleClusters(): void {
    this.clustersVisible.update((visible) => !visible);
  }
}

import { Injectable, signal } from '@angular/core';

import type { IconName } from '../ui/shell/icon';

/** The panels of the side bar; each one opens on the left. */
export type SidePanel = 'catalog' | 'layouts' | 'filter' | 'display' | 'editor';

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
  { id: 'layouts', label: 'Layouts', icon: 'layout', key: 'é', hint: 'How the code is read and placed: relations, placement' },
  { id: 'filter', label: 'Filter', icon: 'filter', key: '"', hint: 'The nodes and links to keep among the active relations' },
  { id: 'display', label: 'Display', icon: 'eye', key: "'", hint: 'The look: colours, shapes, sizes, labels, links' },
  { id: 'editor', label: 'Editor', icon: 'code', key: '-', hint: 'Read and edit the code of the selected node' },
];

@Injectable({ providedIn: 'root' })
export class LayoutService {
  readonly sidePanel = signal<SidePanel | null>('catalog');
  readonly tableVisible = signal(false);
  readonly debugVisible = signal(false);
  readonly statsVisible = signal(true);
  readonly navigationVisible = signal(true);
  /** The popup to parse a code base. */
  readonly parseOpen = signal(false);
  /** Height of the table dock, in pixels. */
  readonly tableHeight = signal(320);

  toggleSidePanel(panel: SidePanel): void {
    this.sidePanel.update((current) => (current === panel ? null : panel));
  }

  openPanel(panel: SidePanel): void {
    this.sidePanel.set(panel);
  }

  toggleTable(): void {
    this.tableVisible.update((visible) => !visible);
  }

  toggleDebug(): void {
    this.debugVisible.update((visible) => !visible);
  }

  toggleStats(): void {
    this.statsVisible.update((visible) => !visible);
  }

  toggleNavigation(): void {
    this.navigationVisible.update((visible) => !visible);
  }
}

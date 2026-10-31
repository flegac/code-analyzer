import { Injectable, signal } from '@angular/core';

/** The stages of the workflow, shown in the side panel. */
export type SidePanel = 'catalog' | 'pipeline' | 'display' | 'editor';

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

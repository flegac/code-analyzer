import { Injectable, computed, signal } from '@angular/core';

import type { Block } from '../../views/operations/block';
import type { LibraryOptions } from '../../views/operations/libraries';
import type { AppliedViews } from '../../views/operations/stored-view';
import type { PhysicsConfig, VisualConfig } from '../../views/model/visual-config';
import type { ClusterState } from '../../layout/clusters/services/cluster.service';
import type { LoadedProject } from './project.service';

/** What the user left behind when switching away from a tab. */
export interface SavedTabState {
  blocks: readonly Block[];
  libraries: LibraryOptions;
  /** The kinds of link unticked and not yet taken out of the layout. */
  hiddenEdgeKinds?: readonly string[];
  hideTests?: boolean;
  cluster: ClusterState;
  visual: VisualConfig;
  physics: PhysicsConfig;
  applied?: AppliedViews;
  positions?: ReadonlyMap<string, { x: number; y: number; z: number }>;
}

export interface Tab {
  /** Folder name under `data/projects`, or `local:<name>` for a folder opened from disk. */
  id: string;
  title: string;
  /** Filled when the tab is first shown, then reused: switching tabs never reloads a project. */
  loaded?: LoadedProject;
  saved?: SavedTabState;
}

/** The open graphs, editor-style: one tab per graph, one active. */
@Injectable({ providedIn: 'root' })
export class TabsService {
  readonly tabs = signal<readonly Tab[]>([]);
  readonly activeId = signal<string | null>(null);
  readonly active = computed(() => this.tabs().find((tab) => tab.id === this.activeId()) ?? null);
  /** The project of the server the active tab shows (its files can be read and edited), null for a local one. */
  readonly serverProject = computed(() => {
    const id = this.activeId();
    return id !== null && !id.startsWith('local:') ? id : null;
  });

  find(id: string): Tab | undefined {
    return this.tabs().find((tab) => tab.id === id);
  }

  /** Adds the tab when missing; returns it either way. */
  ensure(id: string, title: string, loaded?: LoadedProject): Tab {
    const existing = this.find(id);
    if (existing) return existing;
    const tab: Tab = { id, title, loaded };
    this.tabs.update((tabs) => [...tabs, tab]);
    return tab;
  }

  activate(id: string): void {
    if (this.find(id)) this.activeId.set(id);
  }

  /**
   * Removes a tab. When it was the active one, nothing stays active and the id of the tab to show
   * instead is returned (null when none is left or when another tab was closed).
   */
  close(id: string): string | null {
    const tabs = this.tabs();
    const index = tabs.findIndex((tab) => tab.id === id);
    if (index < 0) return null;

    const remaining = tabs.filter((tab) => tab.id !== id);
    this.tabs.set(remaining);
    if (this.activeId() !== id) return null;

    this.activeId.set(null);
    return remaining[Math.min(index, remaining.length - 1)]?.id ?? null;
  }

  /** Id of the tab `step` positions after the active one, wrapping around. */
  neighbour(step: number): string | null {
    const tabs = this.tabs();
    if (tabs.length === 0) return null;
    const index = tabs.findIndex((tab) => tab.id === this.activeId());
    return tabs[(index + step + tabs.length) % tabs.length].id;
  }
}

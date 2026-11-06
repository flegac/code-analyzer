import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';

import { buildTree } from '../core/files/file-tree';
import { ApiService, type ProjectFile } from './api.service';
import { LiveService } from './live.service';
import { TabsService } from './tabs.service';

/** The files of the open project as an IDE shows them: a tree, kept up to date with the project. */
@Injectable({ providedIn: 'root' })
export class BrowserService {
  private readonly api = inject(ApiService);
  private readonly tabs = inject(TabsService);
  private readonly live = inject(LiveService);

  readonly files = signal<readonly ProjectFile[]>([]);
  readonly tree = computed(() => buildTree(this.files()));
  readonly project = computed(() => {
    const id = this.tabs.activeId();
    return id !== null && !id.startsWith('local:') ? id : null;
  });

  constructor() {
    effect(() => {
      const project = this.project();
      untracked(() => void this.refresh(project));
    });
    effect(() => {
      const revision = this.live.revision();
      untracked(() => revision > 0 && void this.refresh(this.project()));
    });
  }

  private async refresh(project: string | null): Promise<void> {
    if (!project) return this.files.set([]);
    try {
      this.files.set(await this.api.files(project));
    } catch {
      this.files.set([]);
    }
  }
}

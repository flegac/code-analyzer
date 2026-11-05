import { Injectable, effect, inject, signal, untracked } from '@angular/core';

import { ApiService, type NodeSource } from './api.service';
import { GraphService } from './graph.service';
import { LiveService } from './live.service';
import { TabsService } from './tabs.service';

/** What the code panel shows: the file of the selected node, and the lines of the node in it. */
export interface CodeView {
  node: NodeSource;
  /** The whole file. */
  file: string;
}

/**
 * Reads the code of the selected node: the server tells where the node is (file, lines), then gives the file, so that
 * the node is seen in its context. Nothing is written back: the code is only read.
 */
@Injectable({ providedIn: 'root' })
export class CodeService {
  private readonly api = inject(ApiService);
  private readonly graphs = inject(GraphService);
  private readonly tabs = inject(TabsService);
  private readonly live = inject(LiveService);

  readonly view = signal<CodeView | null>(null);
  /** Why there is nothing to show, when there is not. */
  readonly message = signal<string | null>(null);
  readonly busy = signal(false);

  readonly project = () => {
    const id = this.tabs.activeId();
    return id !== null && !id.startsWith('local:') ? id : null;
  };

  private requested = '';

  constructor() {
    effect(() => {
      const project = this.project();
      const id = this.graphs.selectedMember() ?? this.graphs.selected()?.id ?? null;
      const revision = this.live.revision();
      untracked(() => void this.load(project, id, revision));
    });
  }

  private async load(project: string | null, id: string | null, revision: number): Promise<void> {
    if (!project || !id) return;
    const key = `${project}|${id}|${revision}`;
    if (key === this.requested) return;
    this.requested = key;
    this.busy.set(true);
    try {
      const node = await this.api.nodeSource(project, id);
      const file = await this.api.fileText(project, node.path);
      if (this.requested !== key) return;
      this.view.set({ node, file });
      this.message.set(null);
    } catch (error) {
      if (this.requested !== key) return;
      this.view.set(null);
      this.message.set(describe(error));
    } finally {
      if (this.requested === key) this.busy.set(false);
    }
  }
}

function describe(error: unknown): string {
  const status = (error as { status?: number } | null)?.status;
  if (status === 404) return 'This node has no code of its own to show.';
  if (status === 0) return 'The code-parser server is unreachable.';
  const detail = (error as { error?: { detail?: string } } | null)?.error?.detail;
  return detail ?? (error instanceof Error ? error.message : String(error));
}

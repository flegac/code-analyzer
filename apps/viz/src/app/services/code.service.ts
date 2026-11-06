import { Injectable, effect, inject, signal, untracked } from '@angular/core';

import { ApiService } from './api.service';
import { BrowserService } from './browser.service';
import { GraphService } from './graph.service';
import { LiveService } from './live.service';

/** Follows the selected node: its file opens as a tab of the code panel, with the lines of the node put forward. */
@Injectable({ providedIn: 'root' })
export class CodeService {
  private readonly api = inject(ApiService);
  private readonly graphs = inject(GraphService);
  private readonly files = inject(BrowserService);
  private readonly live = inject(LiveService);

  /** Why there is nothing to show for the selected node, when there is not. */
  readonly message = signal<string | null>(null);

  private requested = '';

  constructor() {
    effect(() => {
      const project = this.files.project();
      const id = this.graphs.selectedMember() ?? this.graphs.selected()?.id ?? null;
      const revision = this.live.revision();
      untracked(() => void this.follow(project, id, revision));
    });
  }

  private async follow(project: string | null, id: string | null, revision: number): Promise<void> {
    if (!project || !id) return;
    const key = `${project}|${id}|${revision}`;
    if (key === this.requested) return;
    this.requested = key;
    try {
      const node = await this.api.nodeSource(project, id);
      if (this.requested !== key) return;
      this.message.set(null);
      await this.files.open(node.path, { from: node.startLine, to: node.endLine });
    } catch (error) {
      if (this.requested === key) this.message.set(describe(error));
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

import { Injectable, effect, inject, untracked } from '@angular/core';

import { ApiService } from './api.service';
import { BrowserService } from './browser.service';
import { DocumentsService } from './documents.service';
import { GraphService } from './graph.service';
import { LayoutModeService } from './layout-mode.service';
import { LiveService } from './live.service';

/** Follows the selected node: it opens as a tab of the bottom zone, in its file when it has one, with its lines put forward. */
@Injectable({ providedIn: 'root' })
export class CodeService {
  private readonly api = inject(ApiService);
  private readonly graphs = inject(GraphService);
  private readonly files = inject(BrowserService);
  private readonly documents = inject(DocumentsService);
  private readonly live = inject(LiveService);
  private readonly layoutMode = inject(LayoutModeService);

  private requested = '';
  private selection = '';

  constructor() {
    effect(() => {
      const project = this.files.project();
      const id = this.graphs.selectedMember() ?? this.graphs.selected()?.id ?? null;
      const revision = this.live.revision();
      const nodeId = this.graphs.selected()?.id ?? id;
      untracked(() => void this.follow(project, id, nodeId, revision));
    });
  }

  private async follow(project: string | null, id: string | null, nodeId: string | null, revision: number): Promise<void> {
    if (!project || !id || !nodeId) return;
    const key = `${project}|${id}|${revision}`;
    if (key === this.requested) return;
    this.requested = key;
    // a new revision of the same selection only refreshes the lines, it does not bring the tab back
    const selection = `${project}|${id}`;
    // a phone keeps the graph in view: the code opens on demand, not at every tap
    const activate = selection !== this.selection && !this.layoutMode.mobile();
    this.selection = selection;
    try {
      const node = await this.api.nodeSource(project, id);
      if (this.requested !== key) return;
      this.documents.open({ path: node.path, nodeId, range: { from: node.startLine, to: node.endLine } }, activate);
    } catch (error) {
      if (this.requested !== key) return;
      if ((error as { status?: number } | null)?.status === 404) this.documents.open({ nodeId }, activate);
    }
  }
}

import { Injectable, effect, inject, untracked } from '@angular/core';

import { ApiService } from './api.service';
import { DocumentsService } from './documents.service';
import { GraphService } from '../../graph/services/graph.service';
import { LiveService } from './live.service';
import { TabsService } from './tabs.service';

/** Follows the selected node: its tab, when open, shows its lines; the tab is brought forward only on request. */
@Injectable({ providedIn: 'root' })
export class CodeService {
  private readonly api = inject(ApiService);
  private readonly graphs = inject(GraphService);
  private readonly tabs = inject(TabsService);
  private readonly documents = inject(DocumentsService);
  private readonly live = inject(LiveService);

  private requested = '';

  constructor() {
    effect(() => {
      const project = this.tabs.serverProject();
      const id = this.graphs.selectedMember() ?? this.graphs.selected()?.id ?? null;
      const revision = this.live.revision();
      const nodeId = this.graphs.selected()?.id ?? id;
      untracked(() => void this.follow(project, id, nodeId, revision));
    });
  }

  /** Opens the code of one node of the graph, at its lines. */
  open(id: string): void {
    const project = this.tabs.serverProject();
    if (project) void this.show(project, id, id, true);
  }

  /** Opens a whole file, by its path in the project. */
  openFile(path: string): void {
    this.documents.open({ path, range: null });
  }

  /** Opens the code of the selection and brings its tab forward. */
  view(): void {
    const project = this.tabs.serverProject();
    const id = this.graphs.selectedMember() ?? this.graphs.selected()?.id ?? null;
    const nodeId = this.graphs.selected()?.id ?? id;
    if (project && id && nodeId) void this.show(project, id, nodeId, true);
  }

  private async follow(project: string | null, id: string | null, nodeId: string | null, revision: number): Promise<void> {
    if (!project || !id || !nodeId) return;
    const key = `${project}|${id}|${revision}`;
    if (key === this.requested) return;
    this.requested = key;
    await this.show(project, id, nodeId, false, key);
  }

  private async show(project: string, id: string, nodeId: string, activate: boolean, key?: string): Promise<void> {
    const stale = () => key !== undefined && this.requested !== key;
    try {
      const node = await this.api.nodeSource(project, id);
      if (stale()) return;
      this.documents.open({ path: node.path, nodeId, range: { from: node.startLine, to: node.endLine } }, activate);
    } catch (error) {
      if (stale()) return;
      if ((error as { status?: number } | null)?.status === 404) this.documents.open({ nodeId }, activate);
    }
  }
}

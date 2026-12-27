import { Injectable, computed, inject, signal } from '@angular/core';

import { ApiService, type ParseJob, type ParseRequest } from './api.service';
import { CatalogService } from './catalog.service';
import { LayoutService } from '../../shell/services/layout.service';
import { RecentProjectsService } from './recent-projects.service';
import { SceneService } from '../../scene/services/scene.service';

const POLL_MS = 800;

/** Runs the parser on a folder through the REST API, then shows the graph it produced. */
@Injectable({ providedIn: 'root' })
export class AnalysisService {
  private readonly api = inject(ApiService);
  private readonly catalog = inject(CatalogService);
  private readonly scene = inject(SceneService);
  private readonly recents = inject(RecentProjectsService);
  private readonly layout = inject(LayoutService);

  readonly job = signal<ParseJob | null>(null);
  readonly busy = computed(() => this.job()?.status === 'running');

  async start(request: ParseRequest): Promise<void> {
    if (this.busy()) return;
    try {
      const { id, name } = await this.api.startParse(request);
      this.recents.analysed(name, request);
      this.job.set({ id, name, status: 'running', log: '' });
      await this.follow(id);
    } catch (error) {
      this.job.set({ id: '', name: request.name, status: 'failed', log: describe(error) });
    }
  }

  /** Opens a recent project: as it is when the server still has it, else analysed again from its source. */
  async openRecent(name: string): Promise<void> {
    if (this.catalog.find(name)) return this.scene.openProject(name);
    const source = this.recents.sourceOf(name);
    if (source) await this.again(source);
  }

  /** Analyses a project again from where it came from, to get its latest state; without a source, only redraw it. */
  async reload(name: string): Promise<void> {
    const source = this.recents.sourceOf(name);
    if (source) await this.again({ ...source, name });
    else this.scene.restart();
  }

  /**
   * A project is parsed again as it was. A database is read with the login the server keeps for it; when that fails
   * (no login kept, or it is no longer accepted) the dialog opens on the address, to give a login again.
   */
  private async again(source: ParseRequest): Promise<void> {
    await this.start(source);
    if (!source.database || this.job()?.status !== 'failed') return;
    this.layout.parseDatabase.set(source.database);
    this.layout.parseUser.set('');
    this.layout.parseSource.set('database');
    this.layout.parseOpen.set(true);
  }

  private async follow(id: string): Promise<void> {
    for (;;) {
      const job = await this.api.job(id);
      this.job.set(job);
      if (job.status !== 'running') {
        if (job.status === 'done') await this.show(job.name);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }

  private async show(name: string): Promise<void> {
    await this.catalog.refresh();
    await this.scene.openFresh(name);
  }
}

function describe(error: unknown): string {
  const detail = (error as { error?: { detail?: string } } | null)?.error?.detail;
  if ((error as { status?: number } | null)?.status === 0) return 'The code-parser server is unreachable (just api).';
  return detail ?? (error instanceof Error ? error.message : String(error));
}

import { Injectable, computed, inject, signal } from '@angular/core';

import { ApiService, type ParseJob, type ParseRequest } from './api.service';
import { CatalogService } from './catalog.service';
import { SceneService } from './scene.service';

const POLL_MS = 800;

/** Runs the parser on a folder through the REST API, then shows the graph it produced. */
@Injectable({ providedIn: 'root' })
export class AnalysisService {
  private readonly api = inject(ApiService);
  private readonly catalog = inject(CatalogService);
  private readonly scene = inject(SceneService);

  readonly job = signal<ParseJob | null>(null);
  readonly busy = computed(() => this.job()?.status === 'running');

  async start(request: ParseRequest): Promise<void> {
    if (this.busy()) return;
    try {
      const { id, name } = await this.api.startParse(request);
      this.job.set({ id, name, status: 'running', log: '' });
      await this.follow(id);
    } catch (error) {
      this.job.set({ id: '', name: request.name, status: 'failed', log: describe(error) });
    }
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

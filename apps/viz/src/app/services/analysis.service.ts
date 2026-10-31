import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { CatalogService } from './catalog.service';
import { SceneService } from './scene.service';

export interface AnalysisRequest {
  root: string;
  name: string;
  langs: string[];
  exclude: string[];
}

export interface AnalysisJob {
  id: string;
  name: string;
  status: 'running' | 'done' | 'failed';
  log: string;
}

const POLL_MS = 800;

/** Runs the parser on a folder through the local API, then shows the graph it produced. */
@Injectable({ providedIn: 'root' })
export class AnalysisService {
  private readonly http = inject(HttpClient);
  private readonly catalog = inject(CatalogService);
  private readonly scene = inject(SceneService);

  readonly job = signal<AnalysisJob | null>(null);
  readonly busy = computed(() => this.job()?.status === 'running');

  async start(request: AnalysisRequest): Promise<void> {
    if (this.busy()) return;
    try {
      const { id, name } = await firstValueFrom(this.http.post<{ id: string; name: string }>('api/parse', request));
      this.job.set({ id, name, status: 'running', log: '' });
      await this.follow(id);
    } catch (error) {
      this.job.set({ id: '', name: request.name, status: 'failed', log: describe(error) });
    }
  }

  private async follow(id: string): Promise<void> {
    for (;;) {
      const job = await firstValueFrom(this.http.get<AnalysisJob>(`api/jobs/${id}`));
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
  const detail = (error as { error?: { detail?: string | { msg: string }[] } } | null)?.error?.detail;
  if (Array.isArray(detail)) return detail.map(({ msg }) => msg).join('\n');
  return detail ?? (error instanceof Error ? error.message : String(error));
}

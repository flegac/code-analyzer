import { Injectable, computed, inject, signal } from '@angular/core';

import type { Digest } from '../operations/digest';
import { toMarkdown } from '../operations/markdown';
import { toPrompt } from '../operations/prompt';
import { DEFAULT_REPORT_FILTER, type ReportFilter, buildReport } from '../operations/report-model';
import { ApiService } from '../../workspace/services/api.service';
import { ProjectService } from '../../workspace/services/project.service';

export type ReportStatus = 'idle' | 'loading' | 'ready' | 'error';

/** What the server is asked: the heaviest findings of every rule, and whether the nodes of libraries count. */
export interface ReportRequest {
  perRule: number;
  external: boolean;
}

export const DEFAULT_REPORT_REQUEST: ReportRequest = { perRule: 100, external: false };

/**
 * The problems of the project: the server sends the findings as data (a digest), the viewer ranks, filters and writes them up as
 * markdown, to read in a popup and to copy into a prompt.
 */
@Injectable({ providedIn: 'root' })
export class ReportService {
  private readonly api = inject(ApiService);
  private readonly projects = inject(ProjectService);

  readonly open = signal(false);
  readonly status = signal<ReportStatus>('idle');
  readonly message = signal('');
  readonly digest = signal<Digest | null>(null);
  readonly filter = signal<ReportFilter>(DEFAULT_REPORT_FILTER);
  readonly request = signal<ReportRequest>(DEFAULT_REPORT_REQUEST);

  readonly model = computed(() => {
    const digest = this.digest();
    return digest ? buildReport(digest, this.filter()) : null;
  });
  readonly markdown = computed(() => {
    const model = this.model();
    return model ? toMarkdown(model) : '';
  });
  /** The problems alone, as a short prompt to paste into an agent. */
  readonly prompt = computed(() => {
    const model = this.model();
    return model ? toPrompt(model) : '';
  });
  /** Whether the filter differs from the default: what the button shows. */
  readonly filtered = computed(() => {
    const { minLevel, lenses, codes, text } = this.filter();
    return minLevel !== DEFAULT_REPORT_FILTER.minLevel || lenses.length > 0 || codes.length > 0 || text.trim() !== '';
  });

  private counter = 0;

  hasProject(): boolean {
    return this.projects.project() !== null;
  }

  async show(): Promise<void> {
    this.open.set(true);
    if (this.digest() === null || this.digestOf !== this.projects.project()?.name) await this.generate();
  }

  close(): void {
    this.open.set(false);
  }

  setFilter(changes: Partial<ReportFilter>): void {
    this.filter.update((filter) => ({ ...filter, ...changes }));
  }

  resetFilter(): void {
    this.filter.set(DEFAULT_REPORT_FILTER);
  }

  setRequest(changes: Partial<ReportRequest>): void {
    this.request.update((request) => ({ ...request, ...changes }));
  }

  private digestOf = '';

  /** Asks the server for the digest again; an answer that comes after a newer request is dropped. */
  async generate(): Promise<void> {
    const project = this.projects.project();
    if (!project) return;
    const counter = ++this.counter;
    this.status.set('loading');
    try {
      const digest = await this.api.report(project.name, this.request());
      if (counter !== this.counter) return;
      this.digest.set(digest);
      this.digestOf = project.name;
      this.message.set('');
      this.status.set('ready');
    } catch {
      if (counter !== this.counter) return;
      this.message.set('The report comes from the code-parser server: it could not be made for this project.');
      this.status.set('error');
    }
  }
}

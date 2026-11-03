import { Injectable, inject, signal } from '@angular/core';

import { ApiService } from './api.service';
import { ProjectService } from './project.service';

export type ReportStatus = 'idle' | 'loading' | 'ready' | 'error';

/** How much the report holds: it is cut so that it stays short enough for a prompt. */
export interface ReportOptions {
  /** Nodes, links and files in the rankings. */
  top: number;
  /** Findings listed under each rule. */
  perRule: number;
  /** Audit the nodes of libraries too. */
  external: boolean;
}

export const DEFAULT_REPORT_OPTIONS: ReportOptions = { top: 25, perRule: 8, external: false };

/** The plain-text report of the problems of the project, asked of the parser server: shown in a popup, to copy into a prompt. */
@Injectable({ providedIn: 'root' })
export class ReportService {
  private readonly api = inject(ApiService);
  private readonly projects = inject(ProjectService);

  readonly open = signal(false);
  readonly status = signal<ReportStatus>('idle');
  readonly text = signal('');
  readonly message = signal('');
  readonly options = signal<ReportOptions>(DEFAULT_REPORT_OPTIONS);

  private request = 0;

  /** Whether there is a project to report on. */
  hasProject(): boolean {
    return this.projects.project() !== null;
  }

  async show(): Promise<void> {
    this.open.set(true);
    await this.generate();
  }

  close(): void {
    this.open.set(false);
  }

  setOptions(changes: Partial<ReportOptions>): void {
    this.options.update((options) => ({ ...options, ...changes }));
  }

  /** Asks the server for the report with the current options; an answer that comes after a newer request is dropped. */
  async generate(): Promise<void> {
    const project = this.projects.project();
    if (!project) return;
    const request = ++this.request;
    this.status.set('loading');
    try {
      const text = await this.api.report(project.name, this.options());
      if (request !== this.request) return;
      this.text.set(text);
      this.message.set('');
      this.status.set('ready');
    } catch {
      if (request !== this.request) return;
      this.text.set('');
      this.message.set('The report comes from the code-parser server: it could not be made for this project.');
      this.status.set('error');
    }
  }
}

import { Injectable, signal } from '@angular/core';

import type { ParseRequest } from './api.service';

const STORAGE_KEY = 'code-analyzer.recent-projects';
const MAX_RECENT = 12;

export interface RecentProject {
  name: string;
  /** What produced the project, to analyse it again: a git address or a folder of the server. */
  source?: ParseRequest;
  openedAt: number;
}

/** The projects opened lately, and where each came from, kept in the browser. */
@Injectable({ providedIn: 'root' })
export class RecentProjectsService {
  readonly projects = signal<readonly RecentProject[]>(read());

  sourceOf(name: string): ParseRequest | undefined {
    return this.projects().find((project) => project.name === name)?.source;
  }

  /** A project was opened; what is known of its source is kept. */
  opened(name: string): void {
    this.put({ name, source: this.sourceOf(name), openedAt: Date.now() });
  }

  /** A project was analysed from `source`. */
  /** Remembers where a project came from; never the password of a database. */
  analysed(name: string, { password: _password, ...source }: ParseRequest): void {
    this.put({ name, source: { ...source, name }, openedAt: Date.now() });
  }

  forget(name: string): void {
    this.set(this.projects().filter((project) => project.name !== name));
  }

  clear(): void {
    this.set([]);
  }

  private put(project: RecentProject): void {
    this.set([project, ...this.projects().filter((other) => other.name !== project.name)].slice(0, MAX_RECENT));
  }

  private set(projects: readonly RecentProject[]): void {
    this.projects.set(projects);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
    } catch {
      // storage can be refused: the list then lasts for the session only
    }
  }
}

function read(): readonly RecentProject[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((entry): entry is RecentProject => typeof entry?.name === 'string') : [];
  } catch {
    return [];
  }
}

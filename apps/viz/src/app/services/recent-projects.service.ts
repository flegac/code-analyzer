import { Injectable, signal } from '@angular/core';

import type { ParseRequest } from './api.service';
import { splitDatabaseAddress } from './database-address';

export const RECENT_PROJECTS_KEY = 'code-analyzer.recent-projects';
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

  /** A project was analysed from `source`. Remembers where it came from; never the login of a database (the server keeps it). */
  analysed(name: string, request: ParseRequest): void {
    this.put({ name, source: { ...withoutLogin(request), name }, openedAt: Date.now() });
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
      localStorage.setItem(RECENT_PROJECTS_KEY, JSON.stringify(projects));
    } catch {
      // storage can be refused: the list then lasts for the session only
    }
  }
}

/** The request without the user and the password of its database, nor those its address may hold. */
function withoutLogin({ user: _user, password: _password, ...request }: ParseRequest): ParseRequest {
  return request.database ? { ...request, database: splitDatabaseAddress(request.database).address } : request;
}

function read(): readonly RecentProject[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_PROJECTS_KEY) ?? '[]');
    const known = Array.isArray(parsed) ? parsed.filter((entry): entry is RecentProject => typeof entry?.name === 'string') : [];
    // what an older version kept may hold a login: it is dropped as it is read
    return known.map((entry) => (entry.source ? { ...entry, source: withoutLogin(entry.source) } : entry));
  } catch {
    return [];
  }
}

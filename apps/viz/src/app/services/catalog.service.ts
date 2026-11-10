import { Injectable, computed, inject, signal } from '@angular/core';

import { type CatalogEntry, matchesQuery } from '../core/catalog/catalog';
import { ApiService } from './api.service';

const REFRESH_POLL_MS = 2000;
const MAX_POLLS = 60;

/** The graphs available to the viewer, as listed by the REST API. */
@Injectable({ providedIn: 'root' })
export class CatalogService {
  private readonly api = inject(ApiService);

  readonly entries = signal<readonly CatalogEntry[]>([]);
  readonly query = signal('');
  readonly loaded = signal(false);
  /** True when the server did not answer the last refresh. */
  readonly unreachable = signal(false);

  private timer: ReturnType<typeof setTimeout> | undefined;
  private polls = 0;

  readonly visible = computed(() => this.entries().filter((entry) => matchesQuery(entry, this.query())));

  async refresh(): Promise<void> {
    try {
      this.entries.set(await this.api.projects());
      this.unreachable.set(false);
    } catch {
      this.entries.set([]);
      this.unreachable.set(true);
    }
    this.loaded.set(true);
    this.watchRefreshing();
  }

  /** Projects the server is parsing again (their format is out of date) show up as they finish. */
  private watchRefreshing(): void {
    clearTimeout(this.timer);
    const waiting = this.entries().some((entry) => entry.refreshing || entry.stale);
    this.polls = waiting ? this.polls + 1 : 0;
    // a project whose folder is gone stays stale: give up after a while
    if (waiting && this.polls <= MAX_POLLS) this.timer = setTimeout(() => void this.refresh(), REFRESH_POLL_MS);
  }

  /** Removes a project from the server's catalogue (its parsed graph and settings; the code itself is untouched). */
  async remove(id: string): Promise<void> {
    await this.api.removeProject(id);
    await this.refresh();
  }

  find(id: string): CatalogEntry | undefined {
    return this.entries().find((entry) => entry.id === id);
  }
}

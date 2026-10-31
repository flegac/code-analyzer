import { Injectable, computed, inject, signal } from '@angular/core';

import { type CatalogEntry, matchesQuery } from '../core/catalog/catalog';
import { ApiService } from './api.service';

/** The graphs available to the viewer, as listed by the REST API. */
@Injectable({ providedIn: 'root' })
export class CatalogService {
  private readonly api = inject(ApiService);

  readonly entries = signal<readonly CatalogEntry[]>([]);
  readonly query = signal('');
  readonly loaded = signal(false);
  /** True when the server did not answer the last refresh. */
  readonly unreachable = signal(false);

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
  }

  find(id: string): CatalogEntry | undefined {
    return this.entries().find((entry) => entry.id === id);
  }
}

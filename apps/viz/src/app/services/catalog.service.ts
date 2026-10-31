import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { type Catalog, type CatalogEntry, matchesQuery } from '../core/catalog/catalog';
import { DataSourceService } from './data-source.service';

/** The graphs available to the viewer, as listed by `projects/catalog.json`. */
@Injectable({ providedIn: 'root' })
export class CatalogService {
  private readonly http = inject(HttpClient);
  private readonly source = inject(DataSourceService);

  readonly entries = signal<readonly CatalogEntry[]>([]);
  readonly query = signal('');
  readonly loaded = signal(false);

  readonly visible = computed(() => this.entries().filter((entry) => matchesQuery(entry, this.query())));

  async refresh(): Promise<void> {
    const catalog = await firstValueFrom(this.http.get<Catalog>(this.source.url('catalog.json'))).catch(() => null);
    this.entries.set(catalog?.projects ?? []);
    this.loaded.set(true);
  }

  find(id: string): CatalogEntry | undefined {
    return this.entries().find((entry) => entry.id === id);
  }
}

import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/**
 * Where the graphs are read from. With the local API (started by `just viz`) they come live from
 * `data/projects`, so new analyses show up at once; without it, from the copy bundled at build time.
 */
@Injectable({ providedIn: 'root' })
export class DataSourceService {
  private readonly http = inject(HttpClient);

  /** True when the local API answers: analyses can be started from the catalogue. */
  readonly apiAvailable = signal(false);
  private readonly base = signal('projects');

  url(path: string): string {
    return `${this.base()}/${path}`;
  }

  async detect(): Promise<void> {
    const health = await firstValueFrom(this.http.get<{ ok?: boolean }>('api/health')).catch(() => null);
    const available = health?.ok === true;
    this.apiAvailable.set(available);
    this.base.set(available ? 'api/data' : 'projects');
  }
}

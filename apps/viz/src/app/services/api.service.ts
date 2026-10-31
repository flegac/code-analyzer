import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { type Observable, firstValueFrom } from 'rxjs';

import type { CatalogEntry } from '../core/catalog/catalog';
import type { ProjectConfig } from '../core/graph/project';

export interface ParseRequest {
  root: string;
  /** Empty: named after the folder. */
  name: string;
  /** Empty: every language. */
  langs: string[];
  exclude: string[];
  gitignore: boolean;
}

export interface Folder {
  name: string;
  path: string;
  /** Looks like the root of a code base. */
  project: boolean;
}

export interface Listing {
  path: string;
  parent: string | null;
  folders: Folder[];
}

export interface Place {
  name: string;
  path: string;
}

export interface ParseJob {
  id: string;
  name: string;
  status: 'running' | 'done' | 'failed';
  log: string;
}

const projectUrl = (name: string) => `api/projects/${encodeURIComponent(name)}`;

/** The REST API of the code-parser server: the viewer reads and writes the catalogue only through it. */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  projects(): Promise<CatalogEntry[]> {
    return firstValueFrom(this.http.get<CatalogEntry[]>('api/projects'));
  }

  config(name: string): Promise<ProjectConfig> {
    return firstValueFrom(this.http.get<ProjectConfig>(`${projectUrl(name)}/config`));
  }

  /** The `code-graph/2` document, `null` for a project without one (legacy format). */
  graph(name: string): Promise<unknown | null> {
    return this.orNull(this.http.get<unknown>(`${projectUrl(name)}/graph`));
  }

  /** Another json document of the project: preset, legacy relation or features. */
  document<T>(name: string, path: string): Promise<T | null> {
    return this.orNull(this.http.get<T>(`${projectUrl(name)}/files/${path}`));
  }

  /** Sub-folders of a folder of the machine, by default the one next to the repository. */
  browse(path?: string): Promise<Listing> {
    const params = path ? { params: { path } } : {};
    return firstValueFrom(this.http.get<Listing>('api/browse', params));
  }

  places(): Promise<Place[]> {
    return firstValueFrom(this.http.get<Place[]>('api/places'));
  }

  startParse(request: ParseRequest): Promise<{ id: string; name: string }> {
    return firstValueFrom(this.http.post<{ id: string; name: string }>('api/parse', request));
  }

  job(id: string): Promise<ParseJob> {
    return firstValueFrom(this.http.get<ParseJob>(`api/jobs/${id}`));
  }

  private orNull<T>(request: Observable<T>): Promise<T | null> {
    return firstValueFrom(request).catch(() => null);
  }
}

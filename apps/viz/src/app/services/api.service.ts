import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { type Observable, firstValueFrom } from 'rxjs';

import type { CatalogEntry } from '../core/catalog/catalog';
import type { ProjectConfig } from '../core/graph/project';
import type { StyleProfile } from '../core/style/style-profile';
import type { FilterDocument } from '../core/filters/filter-document';
import type { ProblemReport } from '../core/problems/report';
import type { Digest } from '../core/report/digest';
import type { LayoutDocument } from '../core/layouts/layout-document';
import type { CatalogSummary } from '../core/util/catalog-entry';

/** A language the parser knows: shipped with it, or added as a plugin. */
export interface LanguagePlugin {
  id: string;
  name: string;
  version: string;
  description: string;
  extensions: string[];
  fileNames: string[];
  builtin: boolean;
  enabled: boolean;
}

export interface ParseRequest {
  /** The folder to parse; not used with `git`. */
  root: string;
  /** A git repository (an https address) the server downloads to a temporary folder, parses and forgets. */
  git?: string;
  /** Branch or tag of the repository, default: the one it offers. */
  reference?: string;
  /** A database (`postgres://`, `mysql://`, `mariadb://`, `sqlite://`) whose data model is read instead of code. */
  database?: string;
  /** The user of the database, in place of the one of its address. */
  user?: string;
  /** The password of the database when its address holds none; never kept. */
  password?: string;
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

/** The lines of a node (the whole file for a module) and where they stand in their file. */
export interface NodeSource {
  id: string;
  kind: string;
  path: string;
  lang: 'python' | 'typescript' | 'rust' | 'java' | 'cpp' | 'glsl' | 'slang' | 'sql';
  /** UTF-8 byte range of the lines in the file. */
  start: number;
  end: number;
  startLine: number;
  endLine: number;
  text: string;
}

export interface ParserProblem {
  line: number;
  column: number;
  message: string;
}

export interface ProjectFile {
  path: string;
  lang: string;
  module: string;
  lines: number;
  bytes: number;
}

/** A catalogue of yaml files kept by the server (layouts, styles). */
export class YamlApi<T> {
  constructor(
    private readonly http: HttpClient,
    private readonly base: string,
  ) {}

  list(): Promise<CatalogSummary[]> {
    return firstValueFrom(this.http.get<CatalogSummary[]>(this.base));
  }

  get(id: string): Promise<T> {
    return firstValueFrom(this.http.get<T>(this.url(id)));
  }

  yaml(id: string): Promise<string> {
    return firstValueFrom(this.http.get(`${this.url(id)}/yaml`, { responseType: 'text' }));
  }

  save(id: string, document: T): Promise<T> {
    return firstValueFrom(this.http.put<T>(this.url(id), document));
  }

  /** Saves the yaml text as it is (comments kept); refused (400) when it is not a valid document. */
  async saveYaml(id: string, text: string): Promise<void> {
    await firstValueFrom(this.http.put(`${this.url(id)}/yaml`, text, { responseType: 'text' }));
  }

  async remove(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(this.url(id), { responseType: 'text' }));
  }

  private url(id: string): string {
    return `${this.base}/${encodeURIComponent(id)}`;
  }
}

const projectUrl = (name: string) => `api/projects/${encodeURIComponent(name)}`;

/** The REST API of the code-parser server: the viewer reads and writes the catalogue only through it. */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  readonly layouts = new YamlApi<LayoutDocument>(this.http, 'api/layouts');
  readonly filters = new YamlApi<FilterDocument>(this.http, 'api/filters');
  readonly styleProfiles = new YamlApi<StyleProfile>(this.http, 'api/styles');

  /** The problem report of a project: what the audit of its graph finds wrong, by the rules of a lens. */
  problems(name: string, lens: string): Promise<ProblemReport> {
    return firstValueFrom(this.http.get<ProblemReport>(`${projectUrl(name)}/problems`, { params: { lens } }));
  }

  /** The findings of every lens of a project, as data (a `problem-digest/1`). */
  report(name: string, { perRule, external }: { perRule: number; external: boolean }): Promise<Digest> {
    return firstValueFrom(this.http.get<Digest>(`${projectUrl(name)}/report`, { params: { perRule, external } }));
  }

  projects(): Promise<CatalogEntry[]> {
    return firstValueFrom(this.http.get<CatalogEntry[]>('api/projects'));
  }

  async removeProject(name: string): Promise<void> {
    await firstValueFrom(this.http.delete(projectUrl(name), { responseType: 'text' }));
  }

  saveConfig(name: string, config: ProjectConfig): Promise<ProjectConfig> {
    return firstValueFrom(this.http.put<ProjectConfig>(`${projectUrl(name)}/config`, config));
  }

  config(name: string): Promise<ProjectConfig> {
    return firstValueFrom(this.http.get<ProjectConfig>(`${projectUrl(name)}/config`));
  }

  /** The `code-graph/2` document, `null` when the project has none. */
  graph(name: string): Promise<unknown | null> {
    return this.orNull(this.http.get<unknown>(`${projectUrl(name)}/graph`));
  }

  /** Another json document of the project, such as a preset. */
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

  nodeSource(project: string, id: string): Promise<NodeSource> {
    return firstValueFrom(this.http.get<NodeSource>(`api/live/${encodeURIComponent(project)}/node`, { params: { id } }));
  }

  /** The text of a file of the project, as the server has it. */
  fileText(project: string, path: string): Promise<string> {
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    return firstValueFrom(this.http.get(`api/live/${encodeURIComponent(project)}/source/${encoded}`, { responseType: 'text' }));
  }

  /** The files of the project the server parsed. */
  files(project: string): Promise<ProjectFile[]> {
    return firstValueFrom(this.http.get<ProjectFile[]>(`api/live/${encodeURIComponent(project)}/files`));
  }

  /** Replaces the text of a file, on disk and in the live session. */
  saveFile(project: string, path: string, text: string): Promise<unknown> {
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    return firstValueFrom(this.http.put(`api/live/${encodeURIComponent(project)}/files/${encoded}`, { text }));
  }

  /** The syntax problems a file would have with this text, as the parser reads it; nothing is written. */
  checkText(project: string, path: string, saved: string, text: string): Promise<ParserProblem[]> {
    const changes = [{ start: 0, end: new TextEncoder().encode(saved).length, text }];
    return firstValueFrom(this.http.post<ParserProblem[]>(`api/live/${encodeURIComponent(project)}/check`, { path, changes }));
  }

  startParse(request: ParseRequest): Promise<{ id: string; name: string }> {
    return firstValueFrom(this.http.post<{ id: string; name: string }>('api/parse', request));
  }

  job(id: string): Promise<ParseJob> {
    return firstValueFrom(this.http.get<ParseJob>(`api/jobs/${id}`));
  }

  plugins(): Promise<LanguagePlugin[]> {
    return firstValueFrom(this.http.get<LanguagePlugin[]>('api/plugins'));
  }

  /** Adds a language from its zip archive, or replaces the one with the same id. */
  installPlugin(archive: Blob): Promise<LanguagePlugin> {
    return firstValueFrom(this.http.post<LanguagePlugin>('api/plugins', archive, { headers: { 'Content-Type': 'application/zip' } }));
  }

  /** Removes a plugin added at run time, or restores the language it replaced. */
  removePlugin(id: string): Promise<LanguagePlugin> {
    return firstValueFrom(this.http.delete<LanguagePlugin>(`api/plugins/${encodeURIComponent(id)}`));
  }

  pluginArchivePath(id: string): string {
    return `api/plugins/${encodeURIComponent(id)}/archive`;
  }

  private orNull<T>(request: Observable<T>): Promise<T | null> {
    return firstValueFrom(request).catch(() => null);
  }
}

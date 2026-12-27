import { DOCUMENT } from '@angular/common';
import { Injectable, computed, inject, signal } from '@angular/core';

import { parseCodeGraph } from '../../graph/model/code-graph';
import { domainOf } from '../../graph/model/domain';
import { type Preset, Project, type ProjectConfig } from '../../graph/model/project';
import { ApiService } from './api.service';
import { CatalogService } from './catalog.service';

export interface LoadedProject {
  project: Project;
  preset: Preset | null;
}

/** Where the documents of one project come from: the REST API, or a folder picked on disk. */
interface ProjectReader {
  config(): Promise<ProjectConfig>;
  /** The `code-graph/2` document, `null` when the project has none. */
  graph(config: ProjectConfig): Promise<unknown | null>;
  document<T>(file: string): Promise<T | null>;
}

@Injectable({ providedIn: 'root' })
export class ProjectService {
  private readonly api = inject(ApiService);
  private readonly catalog = inject(CatalogService);
  private readonly document = inject(DOCUMENT);

  /** Project currently displayed. */
  readonly project = signal<Project | null>(null);
  /** What the open project is a graph of: `null` for code, `data-model` for a database. */
  readonly domain = computed(() => domainOf(this.project()?.graph));

  /** The project to open at the start: the one the `?project=` query parameter asks for, else the last one opened that the catalogue still has; null when there is none. */
  startupName(recent: readonly string[]): string | null {
    const requested = new URLSearchParams(this.document.location.search).get('project');
    return requested ?? recent.find((name) => this.catalog.find(name) !== undefined) ?? null;
  }

  loadNamed(name: string): Promise<LoadedProject> {
    return this.load(name, this.apiReader(name));
  }

  /** Loads a project from a folder picked on disk (`<input webkitdirectory>`). */
  async loadFolder(files: FileList): Promise<LoadedProject> {
    const name = files[0].webkitRelativePath.split('/')[0];
    return this.load(name, folderReader(name, files));
  }

  private async load(name: string, reader: ProjectReader): Promise<LoadedProject> {
    const config = await reader.config();
    const preset = await reader.document<Preset>(`presets/${config.preset ?? 'default'}.preset.json`);

    const document = await reader.graph(config);
    if (document !== null) return { project: new Project(name, parseCodeGraph(document), config), preset };

    throw new Error(`Project "${name}" has no ${config.graph ?? 'graph'}.json`);
  }

  private apiReader(name: string): ProjectReader {
    const document = <T>(file: string) => this.api.document<T>(name, file);
    return {
      config: () => this.api.config(name).catch(() => ({})),
      graph: () => this.api.graph(name),
      document,
    };
  }
}

function folderReader(project: string, files: FileList): ProjectReader {
  const byPath = new Map(Array.from(files, (file) => [file.webkitRelativePath, file]));

  const readJson = async <T>(path: string): Promise<T | null> => {
    const file = byPath.get(`${project}/${path}`);
    if (!file) return null;
    try {
      return JSON.parse(await file.text()) as T;
    } catch {
      console.error(`Invalid JSON: ${path}`);
      return null;
    }
  };

  return {
    config: async () => (await readJson<ProjectConfig>('config.json')) ?? {},
    graph: (config) => readJson(`${config.graph ?? 'graph'}.json`),
    document: readJson,
  };
}

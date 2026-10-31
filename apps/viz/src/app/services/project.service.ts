import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';

import { fromLegacy, parseCodeGraph } from '../core/graph/code-graph';
import type { AdjacencyGraph } from '../core/graph/graph.model';
import { type FeatureMaps, type Preset, Project, type ProjectConfig } from '../core/graph/project';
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
  listFeatures(names: string[] | undefined): Promise<FeatureMaps>;
}

@Injectable({ providedIn: 'root' })
export class ProjectService {
  private readonly api = inject(ApiService);
  private readonly catalog = inject(CatalogService);
  private readonly document = inject(DOCUMENT);

  /** Project currently displayed. */
  readonly project = signal<Project | null>(null);

  /** Name requested by the `?project=` query parameter, else the most recent project of the catalogue. */
  defaultName(): string {
    const requested = new URLSearchParams(this.document.location.search).get('project');
    const name = requested ?? this.catalog.entries()[0]?.id;
    if (name) return name;
    throw new Error(
      this.catalog.unreachable()
        ? 'The code-parser server is unreachable: start it with "just api".'
        : 'The catalogue is empty: use "Parse" to add a code base.',
    );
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

    const relation = await reader.document<AdjacencyGraph>(`${config.relation ?? 'relation'}.json`);
    if (relation === null) throw new Error(`Project "${name}" has neither graph.json nor ${config.relation ?? 'relation'}.json`);
    const features = await reader.listFeatures(config.nodeValues);
    return { project: new Project(name, fromLegacy({ name, relation, features }), config), preset };
  }

  private apiReader(name: string): ProjectReader {
    const document = <T>(file: string) => this.api.document<T>(name, file);
    return {
      config: () => this.api.config(name).catch(() => ({})),
      graph: () => this.api.graph(name),
      document,
      listFeatures: async (names) => {
        const entries = await Promise.all(
          (names ?? []).map(async (key) => [key, await document<Record<string, unknown>>(`nodes/${key}.json`)] as const),
        );
        return Object.fromEntries(entries.filter(([, values]) => values !== null)) as FeatureMaps;
      },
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
    listFeatures: async () => {
      const prefix = `${project}/nodes/`;
      const paths = [...byPath.keys()].filter((path) => path.startsWith(prefix) && path.endsWith('.json'));
      const entries = await Promise.all(
        paths.map(async (path) => [path.slice(prefix.length, -'.json'.length), await readJson<Record<string, unknown>>(path.slice(project.length + 1))] as const),
      );
      return Object.fromEntries(entries.filter(([, values]) => values !== null)) as FeatureMaps;
    },
  };
}

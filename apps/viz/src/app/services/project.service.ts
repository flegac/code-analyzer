import { HttpClient } from '@angular/common/http';
import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { fromLegacy, parseCodeGraph } from '../core/graph/code-graph';
import type { AdjacencyGraph } from '../core/graph/graph.model';
import { type FeatureMaps, type Preset, Project, type ProjectConfig } from '../core/graph/project';

export const PROJECTS_URL = 'projects';

export interface LoadedProject {
  project: Project;
  preset: Preset | null;
}

interface JsonReader {
  readJson<T>(path: string): Promise<T | null>;
  listFeatures(project: string, names: string[] | undefined): Promise<FeatureMaps>;
}

@Injectable({ providedIn: 'root' })
export class ProjectService {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);

  /** Project currently displayed. */
  readonly project = signal<Project | null>(null);

  /** Name requested by the `?project=` query parameter, else the one declared in `projects/config.json`. */
  async defaultName(): Promise<string> {
    const requested = new URLSearchParams(this.document.location.search).get('project');
    const name = requested ?? (await this.readJson<{ project: string }>(`${PROJECTS_URL}/config.json`))?.project;
    if (!name) throw new Error('No project requested and no default project configured');
    return name;
  }

  loadNamed(name: string): Promise<LoadedProject> {
    return this.load(name, this.httpReader());
  }

  /** Loads a project from a folder picked on disk (`<input webkitdirectory>`). */
  async loadFolder(files: FileList): Promise<LoadedProject> {
    const name = files[0].webkitRelativePath.split('/')[0];
    return this.load(name, folderReader(files));
  }

  private async load(name: string, reader: JsonReader): Promise<LoadedProject> {
    const path = (file: string) => `${name}/${file}`;

    const config = (await reader.readJson<ProjectConfig>(path('config.json'))) ?? {};
    const preset = await reader.readJson<Preset>(path(`presets/${config.preset ?? 'default'}.preset.json`));

    const document = await reader.readJson<unknown>(path(`${config.graph ?? 'graph'}.json`));
    if (document !== null) return { project: new Project(name, parseCodeGraph(document), config), preset };

    const relation = await reader.readJson<AdjacencyGraph>(path(`${config.relation ?? 'relation'}.json`));
    if (relation === null) throw new Error(`Project "${name}" has neither graph.json nor ${config.relation ?? 'relation'}.json`);
    const classes = await reader.readJson<AdjacencyGraph>(path('classes.json'));
    const features = await reader.listFeatures(name, config.nodeValues);
    return { project: new Project(name, fromLegacy({ name, relation, classes, features }), config), preset };
  }

  private readJson<T>(url: string): Promise<T | null> {
    return firstValueFrom(this.http.get<T>(url)).catch(() => null);
  }

  private httpReader(): JsonReader {
    return {
      readJson: (path) => this.readJson(`${PROJECTS_URL}/${path}`),
      listFeatures: async (project, names) => {
        const entries = await Promise.all(
          (names ?? []).map(async (key) => [key, await this.readJson<Record<string, unknown>>(`${PROJECTS_URL}/${project}/nodes/${key}.json`)] as const),
        );
        return Object.fromEntries(entries.filter(([, values]) => values !== null)) as FeatureMaps;
      },
    };
  }
}

function folderReader(files: FileList): JsonReader {
  const byPath = new Map(Array.from(files, (file) => [file.webkitRelativePath, file]));

  const readJson = async <T>(path: string): Promise<T | null> => {
    const file = byPath.get(path);
    if (!file) return null;
    try {
      return JSON.parse(await file.text()) as T;
    } catch {
      console.error(`Invalid JSON: ${path}`);
      return null;
    }
  };

  return {
    readJson,
    listFeatures: async (project) => {
      const prefix = `${project}/nodes/`;
      const paths = [...byPath.keys()].filter((path) => path.startsWith(prefix) && path.endsWith('.json'));
      const entries = await Promise.all(
        paths.map(async (path) => [path.slice(prefix.length, -'.json'.length), await readJson<Record<string, unknown>>(path)] as const),
      );
      return Object.fromEntries(entries.filter(([, values]) => values !== null)) as FeatureMaps;
    },
  };
}

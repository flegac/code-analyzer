import { Injectable, effect, inject, signal, untracked } from '@angular/core';

import { documentTab } from '../../shell/model/dock-model';
import { type LineRange, forgetFile } from '../editor/code-editor';
import { shortName } from '../../scene/nodes/node-tooltip';
import { ApiService } from './api.service';
import { DockService } from '../../shell/services/dock.service';
import { GraphService } from '../../graph/services/graph.service';
import { TabsService } from './tabs.service';

export type DocumentView = 'code' | 'node';

/** One tab of the bottom zone: a file, a node, or a node in its file, seen as text or as the node it is. */
export interface OpenDocument {
  readonly key: string;
  readonly path: string | null;
  readonly nodeId: string | null;
  readonly range: LineRange | null;
  readonly view: DocumentView;
}

export interface DocumentRequest {
  path?: string | null;
  nodeId?: string | null;
  range?: LineRange | null;
  view?: DocumentView;
}

/** The documents open as tabs of the dock, and the text of their files. */
@Injectable({ providedIn: 'root' })
export class DocumentsService {
  private readonly api = inject(ApiService);
  private readonly tabs = inject(TabsService);
  private readonly dock = inject(DockService);
  private readonly graphs = inject(GraphService);

  readonly documents = signal<ReadonlyMap<string, OpenDocument>>(new Map());
  readonly texts = signal<ReadonlyMap<string, string>>(new Map());
  readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      this.tabs.serverProject();
      untracked(() => this.closeAll());
    });
    effect(() => {
      const tabs = this.dock.tabs();
      untracked(() => this.forget(tabs));
    });
  }

  label(key: string): string {
    const document = this.documents().get(key);
    if (!document) return key;
    return document.path ? document.path.slice(document.path.lastIndexOf('/') + 1) : shortName(document.nodeId ?? key);
  }

  /** Shows a file, a node, or both, in a tab of the bottom zone; it is put forward unless `activate` is off. */
  open(request: DocumentRequest, activate = true): void {
    const path = request.path ?? null;
    const nodeId = request.nodeId ?? (request.path ? this.moduleOf(request.path) : null);
    if (path === null && nodeId === null) return;
    const key = path ?? `node:${nodeId}`;
    const known = this.documents().get(key);
    if (!known && !activate) return;
    const range = request.range === undefined ? (known?.range ?? null) : request.range;
    const next: OpenDocument = {
      key,
      path,
      nodeId: nodeId ?? known?.nodeId ?? null,
      range: known?.range && range && known.range.from === range.from && known.range.to === range.to ? known.range : range,
      view: request.view ?? known?.view ?? (path ? 'code' : 'node'),
    };
    this.documents.update((all) => new Map(all).set(key, next));
    if (path !== null) void this.load(path);
    if (activate) {
      this.error.set(null);
      this.dock.show(documentTab(key));
    }
  }

  /** The node of the module a file is, so that a file opened on its own can be seen as a node too. */
  private moduleOf(path: string): string | null {
    return this.graphs.nodes().find((node) => node.read<string>('kind') === 'module' && node.read<string>('file') === path)?.id ?? null;
  }

  hasDocument(nodeId: string): boolean {
    return [...this.documents().values()].some((document) => document.nodeId === nodeId);
  }

  /** Brings forward the tab that holds a node, as text or as the node it is. */
  reveal(nodeId: string, view: DocumentView): void {
    const document = [...this.documents().values()].find((candidate) => candidate.nodeId === nodeId);
    if (!document) return;
    if (document.path || view === 'node') this.setView(document.key, view);
    this.dock.show(documentTab(document.key));
  }

  setView(key: string, view: DocumentView): void {
    const known = this.documents().get(key);
    if (known) this.documents.update((all) => new Map(all).set(key, { ...known, view }));
  }

  private async load(path: string): Promise<void> {
    const project = this.tabs.serverProject();
    if (!project || this.texts().has(path)) return;
    try {
      const text = await this.api.fileText(project, path);
      this.texts.update((all) => new Map(all).set(path, text));
    } catch (error) {
      this.error.set(describe(error));
    }
  }

  private closeAll(): void {
    for (const key of this.documents().keys()) this.dock.hide(documentTab(key));
    this.forget(new Set());
    this.error.set(null);
  }

  /** What is kept of the documents whose tab is closed goes with it. */
  private forget(tabs: ReadonlySet<string>): void {
    const all = this.documents();
    const gone = [...all.keys()].filter((key) => !tabs.has(documentTab(key)));
    if (gone.length === 0) return;
    const kept = new Map([...all].filter(([key]) => !gone.includes(key)));
    const used = new Set([...kept.values()].map((document) => document.path));
    this.documents.set(kept);
    for (const path of gone.map((key) => all.get(key)?.path).filter((path): path is string => !!path && !used.has(path))) {
      this.texts.update((texts) => new Map([...texts].filter(([other]) => other !== path)));
      void forgetFile(path);
    }
  }
}

function describe(error: unknown): string {
  const detail = (error as { error?: { detail?: string } } | null)?.error?.detail;
  return detail ?? (error instanceof Error ? error.message : String(error));
}

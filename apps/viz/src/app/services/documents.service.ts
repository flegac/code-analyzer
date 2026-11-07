import { Injectable, effect, inject, signal, untracked } from '@angular/core';

import { documentTab } from '../core/dock/dock-model';
import { type LineRange, forgetFile } from '../core/editor/code-editor';
import { shortName } from '../core/render/node-tooltip';
import { ApiService, type ParserProblem } from './api.service';
import { BrowserService } from './browser.service';
import { DockService } from './dock.service';
import { GraphService } from './graph.service';

const CHECK_DELAY_MS = 400;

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

interface Buffer {
  saved: string;
  text: string;
}

/** The documents open as tabs of the dock, and the text of their files as it is edited, before it is saved. */
@Injectable({ providedIn: 'root' })
export class DocumentsService {
  private readonly api = inject(ApiService);
  private readonly files = inject(BrowserService);
  private readonly dock = inject(DockService);
  private readonly graphs = inject(GraphService);

  readonly documents = signal<ReadonlyMap<string, OpenDocument>>(new Map());
  readonly buffers = signal<ReadonlyMap<string, Buffer>>(new Map());
  /** The file opened last, to be marked in the tree. */
  readonly current = signal<string | null>(null);
  readonly message = signal<{ kind: 'ok' | 'error'; text: string } | null>(null);
  readonly busy = signal(false);
  private readonly problems = signal<ReadonlyMap<string, readonly ParserProblem[]>>(new Map());

  constructor() {
    effect(() => {
      this.files.project();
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
    const name = document.path ? document.path.slice(document.path.lastIndexOf('/') + 1) : shortName(document.nodeId ?? key);
    return this.isDirty(document.path) ? `${name} ●` : name;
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
    if (path !== null) {
      if (activate) this.current.set(path);
      void this.load(path);
    }
    if (activate) {
      this.message.set(null);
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

  isDirty(path: string | null): boolean {
    const buffer = path === null ? undefined : this.buffers().get(path);
    return buffer !== undefined && buffer.text !== buffer.saved;
  }

  problemsOf(path: string): readonly ParserProblem[] {
    return this.problems().get(path) ?? [];
  }

  edit(path: string, text: string): void {
    this.patch(path, (buffer) => ({ ...buffer, text }));
  }

  revert(path: string): void {
    this.patch(path, (buffer) => ({ ...buffer, text: buffer.saved }));
  }

  async save(path: string): Promise<void> {
    const project = this.files.project();
    const buffer = this.buffers().get(path);
    if (!project || !buffer || this.busy()) return;
    this.busy.set(true);
    try {
      await this.api.saveFile(project, path, buffer.text);
      this.buffers.update((all) => new Map(all).set(path, { saved: buffer.text, text: this.buffers().get(path)?.text ?? buffer.text }));
      this.message.set({ kind: 'ok', text: 'Saved.' });
    } catch (error) {
      this.message.set({ kind: 'error', text: describe(error) });
    } finally {
      this.busy.set(false);
    }
  }

  /** Asks the parser what is wrong with the text, after a short pause; the pause is cancelled by the returned function. */
  scheduleCheck(path: string): () => void {
    const timer = setTimeout(() => void this.check(path), CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }

  private async check(path: string): Promise<void> {
    const project = this.files.project();
    const buffer = this.buffers().get(path);
    if (!project || !buffer || !this.files.files().some((file) => file.path === path)) return this.setProblems(path, []);
    try {
      const problems = await this.api.checkText(project, path, buffer.saved, buffer.text);
      if (this.buffers().get(path)?.text === buffer.text) this.setProblems(path, problems);
    } catch {
      this.setProblems(path, []);
    }
  }

  private setProblems(path: string, problems: readonly ParserProblem[]): void {
    this.problems.update((all) => new Map(all).set(path, problems));
  }

  private async load(path: string): Promise<void> {
    const project = this.files.project();
    if (!project || this.buffers().has(path)) return;
    try {
      const text = await this.api.fileText(project, path);
      this.buffers.update((all) => (all.has(path) ? all : new Map(all).set(path, { saved: text, text })));
    } catch (error) {
      this.message.set({ kind: 'error', text: describe(error) });
    }
  }

  private patch(path: string, change: (buffer: Buffer) => Buffer): void {
    const buffer = this.buffers().get(path);
    if (buffer) this.buffers.update((all) => new Map(all).set(path, change(buffer)));
  }

  private closeAll(): void {
    for (const key of this.documents().keys()) this.dock.hide(documentTab(key));
    this.forget(new Set());
    this.current.set(null);
    this.message.set(null);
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
      this.buffers.update((buffers) => new Map([...buffers].filter(([other]) => other !== path)));
      this.problems.update((problems) => new Map([...problems].filter(([other]) => other !== path)));
      if (this.current() === path) this.current.set(null);
      void forgetFile(path);
    }
  }
}

function describe(error: unknown): string {
  const detail = (error as { error?: { detail?: string } } | null)?.error?.detail;
  return detail ?? (error instanceof Error ? error.message : String(error));
}

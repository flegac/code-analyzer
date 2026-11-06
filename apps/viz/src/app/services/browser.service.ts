import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';

import type { LineRange } from '../core/editor/code-editor';
import { buildTree, languageOf } from '../core/files/file-tree';
import { ApiService, type ParserProblem, type ProjectFile } from './api.service';
import { LiveService } from './live.service';
import { TabsService } from './tabs.service';

const CHECK_DELAY_MS = 400;

interface Buffer {
  saved: string;
  text: string;
}

/** The files of the open project as an IDE shows them: a tree, and the files opened in it to read and to edit. */
@Injectable({ providedIn: 'root' })
export class BrowserService {
  private readonly api = inject(ApiService);
  private readonly tabs = inject(TabsService);
  private readonly live = inject(LiveService);

  readonly files = signal<readonly ProjectFile[]>([]);
  readonly tree = computed(() => buildTree(this.files()));
  readonly buffers = signal<ReadonlyMap<string, Buffer>>(new Map());
  readonly opened = computed(() => [...this.buffers().keys()]);
  readonly current = signal<string | null>(null);
  readonly message = signal<{ kind: 'ok' | 'error'; text: string } | null>(null);
  readonly busy = signal(false);
  /** What the parser finds wrong in the shown file as it reads now. */
  readonly problems = signal<readonly ParserProblem[]>([]);
  /** The lines of a file to put forward, as asked by the last `open`. */
  readonly target = signal<{ path: string; range: LineRange | null } | null>(null);

  readonly project = computed(() => {
    const id = this.tabs.activeId();
    return id !== null && !id.startsWith('local:') ? id : null;
  });
  readonly text = computed(() => this.buffer(this.current())?.text ?? '');
  readonly savedText = computed(() => this.buffer(this.current())?.saved ?? '');
  readonly language = computed(() => languageOf(this.current() ?? ''));
  readonly dirty = computed(() => this.isDirty(this.current()));

  constructor() {
    effect(() => {
      const project = this.project();
      untracked(() => {
        this.buffers.set(new Map());
        this.current.set(null);
        this.target.set(null);
        this.message.set(null);
        void this.refresh(project);
      });
    });
    effect((onCleanup) => {
      const project = this.project();
      const path = this.current();
      const text = this.text();
      const saved = this.savedText();
      if (!project || path === null || !this.files().some((file) => file.path === path)) return untracked(() => this.problems.set([]));
      const timer = setTimeout(() => void this.check(project, path, saved, text), CHECK_DELAY_MS);
      onCleanup(() => clearTimeout(timer));
    });
    effect(() => {
      const revision = this.live.revision();
      untracked(() => revision > 0 && void this.refresh(this.project()));
    });
  }

  isDirty(path: string | null): boolean {
    const buffer = this.buffer(path);
    return buffer !== undefined && buffer.text !== buffer.saved;
  }

  async open(path: string, range: LineRange | null = null): Promise<void> {
    const project = this.project();
    if (!project) return;
    this.current.set(path);
    this.target.set({ path, range });
    this.message.set(null);
    if (this.buffers().has(path)) return;
    try {
      const text = await this.api.fileText(project, path);
      this.buffers.update((all) => new Map(all).set(path, { saved: text, text }));
    } catch (error) {
      this.message.set({ kind: 'error', text: describe(error) });
    }
  }

  close(path: string): void {
    const all = new Map(this.buffers());
    const keys = [...all.keys()];
    all.delete(path);
    this.buffers.set(all);
    if (this.current() === path) this.current.set(keys[keys.indexOf(path) + 1] ?? keys[keys.indexOf(path) - 1] ?? null);
  }

  edit(text: string): void {
    this.patch((buffer) => ({ ...buffer, text }));
  }

  revert(): void {
    this.patch((buffer) => ({ ...buffer, text: buffer.saved }));
  }

  async save(): Promise<void> {
    const project = this.project();
    const path = this.current();
    const buffer = this.buffer(path);
    if (!project || !path || !buffer || this.busy()) return;
    this.busy.set(true);
    try {
      await this.api.saveFile(project, path, buffer.text);
      this.buffers.update((all) => new Map(all).set(path, { saved: buffer.text, text: this.buffer(path)?.text ?? buffer.text }));
      this.message.set({ kind: 'ok', text: 'Saved.' });
    } catch (error) {
      this.message.set({ kind: 'error', text: describe(error) });
    } finally {
      this.busy.set(false);
    }
  }

  private async check(project: string, path: string, saved: string, text: string): Promise<void> {
    try {
      const problems = await this.api.checkText(project, path, saved, text);
      if (this.current() === path && this.text() === text) this.problems.set(problems);
    } catch {
      this.problems.set([]);
    }
  }

  private async refresh(project: string | null): Promise<void> {
    if (!project) return this.files.set([]);
    try {
      this.files.set(await this.api.files(project));
    } catch {
      this.files.set([]);
    }
  }

  private buffer(path: string | null): Buffer | undefined {
    return path === null ? undefined : this.buffers().get(path);
  }

  private patch(change: (buffer: Buffer) => Buffer): void {
    const path = this.current();
    const buffer = this.buffer(path);
    if (path && buffer) this.buffers.update((all) => new Map(all).set(path, change(buffer)));
  }
}

function describe(error: unknown): string {
  const detail = (error as { error?: { detail?: string } } | null)?.error?.detail;
  return detail ?? (error instanceof Error ? error.message : String(error));
}

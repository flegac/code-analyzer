import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';

import { ApiService, type NodeSource, type SyntaxProblem } from './api.service';
import { GraphService } from './graph.service';
import { LiveService } from './live.service';
import { TabsService } from './tabs.service';

export interface EditorMessage {
  kind: 'info' | 'ok' | 'error';
  text: string;
}

/**
 * Edits the code of the selected node: the server gives the lines of the definition (the whole file
 * for a module), the text is edited here, checked by the server's parser, then written back in place
 * when the user validates. The server refuses the write if the code changed meanwhile.
 */
@Injectable({ providedIn: 'root' })
export class EditorService {
  private readonly api = inject(ApiService);
  private readonly graphs = inject(GraphService);
  private readonly tabs = inject(TabsService);
  private readonly live = inject(LiveService);

  /** The node as read from the server. */
  readonly source = signal<NodeSource | null>(null);
  /** What the editor holds. */
  readonly text = signal('');
  readonly problems = signal<readonly SyntaxProblem[]>([]);
  readonly message = signal<EditorMessage | null>(null);
  readonly busy = signal(false);
  /** The code changed on disk while edits were pending. */
  readonly stale = signal(false);
  /** A node selected while edits were pending, waiting for the user to let them go. */
  readonly incoming = signal<string | null>(null);

  readonly project = computed(() => {
    const id = this.tabs.activeId();
    return id !== null && !id.startsWith('local:') ? id : null;
  });
  readonly dirty = computed(() => {
    const source = this.source();
    return source !== null && this.text() !== source.text;
  });

  private confirmedProblems = false;

  constructor() {
    effect(() => {
      const project = this.project();
      const id = this.graphs.selected()?.id ?? null;
      untracked(() => void this.follow(project, id));
    });
    effect(() => {
      this.live.revision();
      untracked(() => void this.refreshFromDisk());
    });
  }

  /** The text was changed by the user. */
  edit(text: string): void {
    this.text.set(text);
    this.confirmedProblems = false;
  }

  revert(): void {
    const source = this.source();
    if (!source) return;
    this.text.set(source.text);
    this.problems.set([]);
    this.message.set(null);
    this.stale.set(false);
    this.confirmedProblems = false;
  }

  /** Lets the pending edits go and opens the node selected meanwhile. */
  async openIncoming(): Promise<void> {
    const id = this.incoming();
    if (id) await this.load(id);
  }

  /** Reloads the node, losing the pending edits. */
  async reload(): Promise<void> {
    const id = this.source()?.id;
    if (id) await this.load(id);
  }

  async check(): Promise<SyntaxProblem[]> {
    const project = this.project();
    const source = this.source();
    if (!project || !source) return [];
    this.busy.set(true);
    try {
      const problems = await this.api.checkNode(project, source, this.text());
      this.problems.set(problems);
      this.message.set(
        problems.length === 0 ? { kind: 'ok', text: 'No syntax problem.' } : { kind: 'error', text: `${problems.length} syntax problem(s).` },
      );
      return problems;
    } catch (error) {
      this.fail(error);
      return [];
    } finally {
      this.busy.set(false);
    }
  }

  /** Writes the text in place of the node. With syntax problems, the first call only reports them. */
  async apply(): Promise<void> {
    const project = this.project();
    const source = this.source();
    if (!project || !source || !this.dirty() || this.busy()) return;

    const problems = await this.check();
    if (problems.length > 0 && !this.confirmedProblems) {
      this.confirmedProblems = true;
      this.message.set({ kind: 'error', text: `${problems.length} syntax problem(s): apply again to write the code anyway.` });
      return;
    }

    this.busy.set(true);
    try {
      const result = await this.api.replaceNode(project, source.id, source.text, this.text());
      this.confirmedProblems = false;
      this.stale.set(false);
      if (result.node) {
        this.source.set(result.node);
        this.text.set(result.node.text);
        this.message.set({ kind: 'ok', text: `Applied to ${result.node.path}.` });
      } else {
        this.message.set({ kind: 'ok', text: `Applied to ${source.path}. The node no longer has this id (renamed?): select it again.` });
        this.source.set(null);
      }
      this.problems.set([]);
    } catch (error) {
      if (statusOf(error) === 409) this.stale.set(true);
      this.fail(error);
    } finally {
      this.busy.set(false);
    }
  }

  private async follow(project: string | null, id: string | null): Promise<void> {
    if (!project || !id) return;
    if (this.source()?.id === id) return;
    if (this.dirty()) {
      this.incoming.set(id);
      return;
    }
    await this.load(id);
  }

  private async load(id: string): Promise<void> {
    const project = this.project();
    if (!project) return;
    this.incoming.set(null);
    this.busy.set(true);
    try {
      const source = await this.api.nodeSource(project, id);
      this.source.set(source);
      this.text.set(source.text);
      this.problems.set([]);
      this.message.set(null);
      this.stale.set(false);
      this.confirmedProblems = false;
    } catch (error) {
      this.source.set(null);
      this.problems.set([]);
      this.message.set({ kind: 'info', text: statusOf(error) === 404 ? 'This node has no code of its own to edit.' : describe(error) });
    } finally {
      this.busy.set(false);
    }
  }

  /** The code changed on disk or elsewhere: show the new text, unless the user is editing the old one. */
  private async refreshFromDisk(): Promise<void> {
    const project = this.project();
    const source = this.source();
    if (!project || !source || this.busy()) return;
    try {
      const latest = await this.api.nodeSource(project, source.id);
      if (latest.text === source.text && latest.start === source.start) return;
      if (this.dirty()) {
        this.stale.set(true);
        return;
      }
      this.source.set(latest);
      this.text.set(latest.text);
      this.problems.set([]);
    } catch {
      // the node is gone: the next selection starts over
    }
  }

  private fail(error: unknown): void {
    this.message.set({ kind: 'error', text: describe(error) });
  }
}

function statusOf(error: unknown): number | undefined {
  return (error as { status?: number } | null)?.status;
}

function describe(error: unknown): string {
  const detail = (error as { error?: { detail?: string } } | null)?.error?.detail;
  if (statusOf(error) === 0) return 'The code-parser server is unreachable.';
  return detail ?? (error instanceof Error ? error.message : String(error));
}

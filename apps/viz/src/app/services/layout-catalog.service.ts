import { Injectable, computed, inject, signal } from '@angular/core';

import { applyLayout, captureLayout, layoutId, type LayoutSummary } from '../core/layouts/layout-document';
import { ApiService } from './api.service';
import { PhysicsService } from './physics.service';
import { PipelineService } from './pipeline.service';
import { VisualService } from './visual.service';

export interface LayoutMessage {
  kind: 'ok' | 'error';
  text: string;
}

/** The layouts the server keeps as yaml files: list, read and edit them, load one into the view, capture the view into one. */
@Injectable({ providedIn: 'root' })
export class LayoutCatalogService {
  private readonly api = inject(ApiService);
  private readonly pipeline = inject(PipelineService);
  private readonly visual = inject(VisualService);
  private readonly physics = inject(PhysicsService);

  readonly entries = signal<readonly LayoutSummary[]>([]);
  readonly loaded = signal(false);
  readonly unreachable = signal(false);
  /** The layout whose yaml is open in the details. */
  readonly selected = signal<string | null>(null);
  /** The layout last loaded into the view. */
  readonly applied = signal<string | null>(null);
  /** The yaml as saved on the server. */
  readonly savedText = signal('');
  /** The yaml the editor holds. */
  readonly text = signal('');
  readonly message = signal<LayoutMessage | null>(null);
  readonly busy = signal(false);

  readonly dirty = computed(() => this.text() !== this.savedText());

  async refresh(): Promise<void> {
    try {
      this.entries.set(await this.api.layouts());
      this.unreachable.set(false);
    } catch {
      this.entries.set([]);
      this.unreachable.set(true);
    }
    this.loaded.set(true);
  }

  /** Reads the yaml of a layout into the editor. */
  async select(id: string): Promise<void> {
    await this.run(async () => {
      const text = await this.api.layoutYaml(id);
      this.selected.set(id);
      this.savedText.set(text);
      this.text.set(text);
      this.message.set(null);
    });
  }

  edit(text: string): void {
    this.text.set(text);
  }

  revert(): void {
    this.text.set(this.savedText());
    this.message.set(null);
  }

  async save(): Promise<void> {
    const id = this.selected();
    if (id === null) return;
    await this.run(async () => {
      await this.api.saveLayoutYaml(id, this.text());
      this.savedText.set(this.text());
      this.message.set({ kind: 'ok', text: 'Saved.' });
      await this.refresh();
    });
  }

  /** Sets the view to a layout. */
  async load(id: string): Promise<void> {
    await this.run(async () => {
      const applied = applyLayout(await this.api.layout(id), this.pipeline.blocks());
      this.pipeline.blocks.set(applied.blocks);
      this.pipeline.libraries.set(applied.libraries);
      this.visual.patch(applied.visual);
      this.physics.patch(applied.physics);
      this.applied.set(id);
      this.message.set({ kind: 'ok', text: 'Layout loaded.' });
    });
  }

  /** Saves the edits of the open layout, then loads it. */
  async saveAndLoad(): Promise<void> {
    const id = this.selected();
    if (id === null) return;
    if (this.dirty()) await this.save();
    if (!this.dirty()) await this.load(id);
  }

  /** Saves the view as it is under `name` (replacing the layout of that name), and opens it. */
  async capture(name: string, description = ''): Promise<void> {
    const id = layoutId(name);
    if (id === '') {
      this.message.set({ kind: 'error', text: 'Give the layout a name.' });
      return;
    }
    await this.run(async () => {
      const layout = captureLayout(name.trim(), description.trim(), {
        blocks: this.pipeline.blocks(),
        libraries: this.pipeline.libraries(),
        visual: this.visual.config(),
        physics: this.physics.config(),
      });
      await this.api.saveLayout(id, layout);
      await this.refresh();
      const text = await this.api.layoutYaml(id);
      this.selected.set(id);
      this.savedText.set(text);
      this.text.set(text);
      this.applied.set(id);
      this.message.set({ kind: 'ok', text: 'View saved as a layout.' });
    });
  }

  async remove(): Promise<void> {
    const id = this.selected();
    if (id === null) return;
    await this.run(async () => {
      await this.api.deleteLayout(id);
      this.selected.set(null);
      this.savedText.set('');
      this.text.set('');
      if (this.applied() === id) this.applied.set(null);
      this.message.set(null);
      await this.refresh();
    });
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    try {
      await action();
    } catch (error) {
      this.message.set({ kind: 'error', text: describe(error) });
    } finally {
      this.busy.set(false);
    }
  }
}

function describe(error: unknown): string {
  const body = (error as { error?: unknown } | null)?.error;
  const detail = typeof body === 'string' ? detailOf(body) : (body as { detail?: string } | null)?.detail;
  if ((error as { status?: number } | null)?.status === 0) return 'The code-parser server is unreachable.';
  return detail ?? (error instanceof Error ? error.message : String(error));
}

function detailOf(text: string): string {
  try {
    return (JSON.parse(text) as { detail?: string }).detail ?? text;
  } catch {
    return text;
  }
}

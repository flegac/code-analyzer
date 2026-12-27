import { computed, signal } from '@angular/core';

import type { CatalogSummary } from '../../shared/util/catalog-entry';
import { slugOf } from '../../shared/util/slug';
import type { YamlApi } from '../../workspace/services/api.service';

export interface CatalogMessage {
  kind: 'ok' | 'error';
  text: string;
}

/**
 * A catalogue kept by the server as yaml files: list, read and edit them, set the view to one, capture the
 * view into one. What an entry means for the view is left to the subclass.
 */
export abstract class YamlCatalog<T extends { name: string }> {
  protected abstract readonly api: YamlApi<T>;

  readonly entries = signal<readonly CatalogSummary[]>([]);
  readonly loaded = signal(false);
  readonly unreachable = signal(false);
  /** The entry whose yaml is open in the editor. */
  readonly selected = signal<string | null>(null);
  /** The entry last loaded into the view. */
  readonly applied = signal<string | null>(null);
  /** The yaml as saved on the server. */
  readonly savedText = signal('');
  /** The yaml the editor holds. */
  readonly text = signal('');
  readonly message = signal<CatalogMessage | null>(null);
  readonly busy = signal(false);

  readonly dirty = computed(() => this.text() !== this.savedText());

  /** Sets the view to the entry. */
  protected abstract show(entry: T): void;
  /** The entry that restores the view as it is. */
  protected abstract capturing(name: string, description: string | undefined): T;

  async refresh(): Promise<void> {
    try {
      this.entries.set(await this.api.list());
      this.unreachable.set(false);
    } catch {
      this.entries.set([]);
      this.unreachable.set(true);
    }
    this.loaded.set(true);
  }

  /** Reads the yaml of an entry into the editor. */
  async select(id: string): Promise<void> {
    await this.run(async () => this.open(id, await this.api.yaml(id)));
  }

  forget(): void {
    this.selected.set(null);
    this.savedText.set('');
    this.text.set('');
    this.message.set(null);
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
      await this.api.saveYaml(id, this.text());
      this.savedText.set(this.text());
      this.message.set({ kind: 'ok', text: 'Saved.' });
      await this.refresh();
    });
  }

  /** Sets the view to an entry. */
  async load(id: string): Promise<void> {
    await this.run(async () => {
      this.show(await this.api.get(id));
      this.applied.set(id);
      this.message.set({ kind: 'ok', text: 'Loaded.' });
    });
  }

  /** Saves the edits of the open entry, then loads it. */
  async saveAndLoad(): Promise<void> {
    const id = this.selected();
    if (id === null) return;
    if (this.dirty()) await this.save();
    if (!this.dirty()) await this.load(id);
  }

  /** Writes the view as it is into an existing entry, keeping its name and description. */
  async saveViewTo(id: string): Promise<void> {
    const entry = this.entries().find((candidate) => candidate.id === id);
    if (!entry) return;
    await this.run(async () => {
      await this.api.save(id, this.capturing(entry.name, entry.description));
      this.open(id, await this.api.yaml(id));
      this.applied.set(id);
      this.message.set({ kind: 'ok', text: 'Saved in the file.' });
    });
  }

  /** Saves the view as it is under `name` (replacing the entry of that name), and opens it. */
  async capture(name: string, description?: string): Promise<void> {
    const id = slugOf(name);
    if (id === '') {
      this.message.set({ kind: 'error', text: 'Give it a name.' });
      return;
    }
    await this.run(async () => {
      await this.api.save(id, this.capturing(name.trim(), description?.trim() || undefined));
      await this.refresh();
      this.open(id, await this.api.yaml(id));
      this.applied.set(id);
      this.message.set({ kind: 'ok', text: 'Saved.' });
    });
  }

  async remove(): Promise<void> {
    const id = this.selected();
    if (id === null) return;
    await this.run(async () => {
      await this.api.remove(id);
      this.forget();
      if (this.applied() === id) this.applied.set(null);
      await this.refresh();
    });
  }

  protected open(id: string, text: string): void {
    this.selected.set(id);
    this.savedText.set(text);
    this.text.set(text);
    this.message.set(null);
  }

  protected async run(action: () => Promise<void>): Promise<void> {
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

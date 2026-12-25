import { Injectable, inject, signal } from '@angular/core';

import { FilterCatalogService } from './filter-catalog.service';
import { LayoutCatalogService } from './layout-catalog.service';
import { StyleProfileService } from './style-profile.service';

/** Picks a view, and holds what the drawings are about, so that going from one to another and back loses nothing. */
@Injectable({ providedIn: 'root' })
export class ViewsService {
  private readonly layouts = inject(LayoutCatalogService);
  private readonly filters = inject(FilterCatalogService);
  private readonly styles = inject(StyleProfileService);

  readonly module = signal<string | null>(null);
  /** The element whose usages are shown, those shown before it, and how many steps away they are read. */
  readonly element = signal<string | null>(null);
  readonly history = signal<readonly string[]>([]);
  readonly depth = signal(1);
  /** The folders open on the drawing and in the tree beside it, for the files they were opened on. */
  readonly opened = signal<{ files: string; boxes: ReadonlySet<string>; rows: ReadonlySet<string> } | null>(null);

  /** A view is the placement, filter and style of one name, each when there is one. */
  async choose(id: string): Promise<void> {
    await this.layouts.load(id);
    for (const catalog of [this.filters, this.styles]) {
      if (catalog.entries().some((entry) => entry.id === id)) await catalog.load(id);
    }
  }

  showInterface(module: string): Promise<void> {
    this.module.set(module);
    return this.choose('interfaces');
  }

  select(element: string): void {
    const current = this.element();
    if (current !== null && current !== element) this.history.update((history) => [...history, current]);
    this.element.set(element);
  }

  back(): void {
    const history = this.history();
    this.element.set(history.at(-1) ?? null);
    this.history.set(history.slice(0, -1));
  }

  clear(): void {
    this.element.set(null);
    this.history.set([]);
  }

  showUsages(element: string): Promise<void> {
    this.select(element);
    return this.choose('structure');
  }
}

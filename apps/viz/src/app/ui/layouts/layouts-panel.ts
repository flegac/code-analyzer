import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';

import { LayoutCatalogService } from '../../services/layout-catalog.service';
import { Dialog } from '../dialog/dialog';
import { YamlPane } from '../yaml/yaml-pane';

/** Stage 2 of the workflow: the catalogue of layouts, each one a configuration of the view stored as yaml. */
@Component({
  selector: 'cv-layouts-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Dialog, YamlPane],
  styles: `
    .layout-entry {
      display: flex;
      align-items: flex-start;
      gap: 6px;
      padding: 0;
    }
    .layout-entry.active {
      border-color: var(--accent);
    }
    .load {
      display: flex;
      flex: 1;
      flex-direction: column;
      align-items: flex-start;
      min-width: 0;
      padding: 6px 8px;
      border: 0;
      text-align: left;
      background: transparent;
    }
    .edit {
      margin: 6px 6px 0 0;
    }
    .ok {
      color: #7bd88f;
    }
    .error {
      color: #ff8a8a;
    }
  `,
  template: `
    <div class="catalog-search">
      <h3>Layouts</h3>
      <button type="button" title="Reload the list" (click)="layouts.refresh()">🔄</button>
    </div>

    @for (entry of layouts.entries(); track entry.id) {
      <div class="card layout-entry" [class.active]="layouts.applied() === entry.id">
        <button type="button" class="load" title="Set the view to this layout" [disabled]="layouts.busy()" (click)="layouts.load(entry.id)">
          <strong>{{ entry.name }}@if (layouts.applied() === entry.id) { <span class="tag">loaded</span> }</strong>
          @if (entry.description) {
            <span class="muted">{{ entry.description }}</span>
          }
        </button>
        <button type="button" class="edit" title="Read and edit the configuration" (click)="edit(entry.id)">✎ Edit</button>
      </div>
    } @empty {
      <p class="muted">
        @if (!layouts.loaded()) {
          Loading…
        } @else if (layouts.unreachable()) {
          The code-parser server is unreachable: start it with <code>just api</code>.
        } @else {
          No layout yet. Save the current view below.
        }
      </p>
    }

    <section class="card">
      <h3>Save the current view</h3>
      <div class="row">
        <input #name class="grow" type="text" placeholder="Name of the layout" (keydown.enter)="capture(name)" />
        <button type="button" [disabled]="layouts.busy()" title="Store the blocks, the display and the placement as they are" (click)="capture(name)">Save</button>
      </div>
    </section>

    @if (!editing() && layouts.message(); as message) {
      <p [class]="message.kind">{{ message.text }}</p>
    }

    @if (editing() && layouts.selected() !== null) {
      <cv-dialog title="Layout" (closed)="editing.set(false)">
        <cv-yaml-pane [source]="layouts" />
      </cv-dialog>
    }
  `,
})
export class LayoutsPanel {
  protected readonly layouts = inject(LayoutCatalogService);
  protected readonly editing = signal(false);

  constructor() {
    if (!this.layouts.loaded()) void this.layouts.refresh();
  }

  protected async edit(id: string): Promise<void> {
    await this.layouts.select(id);
    this.editing.set(this.layouts.selected() === id);
  }

  protected capture(input: HTMLInputElement): void {
    void this.layouts.capture(input.value).then(() => {
      if (this.layouts.message()?.kind === 'ok') input.value = '';
    });
  }
}

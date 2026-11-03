import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';

import { LayoutCatalogService } from '../../services/layout-catalog.service';
import { Dialog } from '../dialog/dialog';
import { GeneralPlacement } from './general-placement';
import { LayoutPanel } from '../layout/layout-panel';
import { RelationsPanel } from '../relations/relations-panel';
import { YamlPane } from '../yaml/yaml-pane';

type DialogTab = 'relations' | 'placement' | 'yaml';

/**
 * Stage 2 of the workflow: the catalogue of layouts, each one a way to read and place the code, stored as
 * yaml. The details (relations, placement, the yaml itself) are in the popup of the Edit button.
 */
@Component({
  selector: 'cv-layouts-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Dialog, GeneralPlacement, LayoutPanel, RelationsPanel, YamlPane],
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
    .tabs,
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .tabs button.active {
      border-color: var(--accent);
    }
    .scroll {
      max-height: 66vh;
      overflow: auto;
    }
    .ok {
      color: #7bd88f;
    }
    .error {
      color: #ff8a8a;
    }
  `,
  template: `
    <cv-general-placement />

    <div class="catalog-search">
      <h3>Placements</h3>
      <button type="button" title="Reload the list" (click)="layouts.refresh()">🔄</button>
    </div>

    @for (entry of layouts.entries(); track entry.id) {
      <div class="card layout-entry" [class.active]="layouts.applied() === entry.id">
        <button type="button" class="load" title="Set the placement of the view to this one" [disabled]="layouts.busy()" (click)="layouts.load(entry.id)">
          <strong>{{ entry.name }}@if (layouts.applied() === entry.id) { <span class="tag">loaded</span> }</strong>
          @if (entry.description) {
            <span class="muted">{{ entry.description }}</span>
          }
        </button>
        <button type="button" class="edit" title="Relations, placement and yaml" (click)="edit(entry.id)">✎ Edit</button>
      </div>
    } @empty {
      <p class="muted">
        @if (!layouts.loaded()) {
          Loading…
        } @else if (layouts.unreachable()) {
          The code-parser server is unreachable: start it with <code>just api</code>.
        } @else {
          No placement yet. Save the current view below.
        }
      </p>
    }

    <section class="card">
      <h3>Current view</h3>
      <div class="actions">
        <button type="button" title="Relations and placement in detail" (click)="customize()">⚙ Customize</button>
      </div>
      <div class="row">
        <input #name class="grow" type="text" placeholder="Name of the placement" (keydown.enter)="capture(name)" />
        <button type="button" [disabled]="layouts.busy()" title="Store the placement as it is" (click)="capture(name)">Save</button>
      </div>
    </section>

    @if (!editing() && layouts.message(); as message) {
      <p [class]="message.kind">{{ message.text }}</p>
    }

    @if (editing()) {
      <cv-dialog [title]="layouts.selected() === null ? 'Placement' : 'Placement · ' + layouts.selected()" (closed)="editing.set(false)">
        <div class="tabs">
          <button type="button" [class.active]="shownTab() === 'relations'" (click)="tab.set('relations')">Relations</button>
          <button type="button" [class.active]="shownTab() === 'placement'" (click)="tab.set('placement')">Placement</button>
          @if (layouts.selected() !== null) {
            <button type="button" [class.active]="shownTab() === 'yaml'" (click)="tab.set('yaml')">YAML</button>
          }
        </div>
        @switch (shownTab()) {
          @case ('relations') {
            <div class="scroll"><cv-relations-panel /></div>
          }
          @case ('placement') {
            <div class="scroll"><cv-layout-panel /></div>
          }
          @case ('yaml') {
            <cv-yaml-pane [source]="layouts" />
          }
        }
        @if (shownTab() !== 'yaml' && layouts.selected(); as id) {
          <div class="actions">
            <button type="button" class="primary" [disabled]="layouts.busy()" title="Write this placement in the file" (click)="layouts.saveViewTo(id)">Save this placement in the file</button>
          </div>
          @if (layouts.message(); as message) {
            <p [class]="message.kind">{{ message.text }}</p>
          }
        }
      </cv-dialog>
    }
  `,
})
export class LayoutsPanel {
  protected readonly layouts = inject(LayoutCatalogService);
  protected readonly editing = signal(false);
  protected readonly tab = signal<DialogTab>('relations');

  constructor() {
    if (!this.layouts.loaded()) void this.layouts.refresh();
  }

  /** The yaml needs an open layout; without one the first tab is shown. */
  protected shownTab(): DialogTab {
    return this.tab() === 'yaml' && this.layouts.selected() === null ? 'relations' : this.tab();
  }

  /** Opens the layout in the popup, and sets the view to it so the forms shown are its own. */
  protected async edit(id: string): Promise<void> {
    await this.layouts.load(id);
    await this.layouts.select(id);
    this.tab.set('relations');
    this.editing.set(this.layouts.selected() === id);
  }

  protected customize(): void {
    this.layouts.forget();
    this.tab.set('relations');
    this.editing.set(true);
  }

  protected capture(input: HTMLInputElement): void {
    void this.layouts.capture(input.value).then(() => {
      if (this.layouts.message()?.kind === 'ok') input.value = '';
    });
  }
}

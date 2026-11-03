import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';

import { FilterCatalogService } from '../../services/filter-catalog.service';
import { Dialog } from '../dialog/dialog';
import { YamlPane } from '../yaml/yaml-pane';

/** The filters kept as yaml files by the server: one click shows what a reading of the code needs. */
@Component({
  selector: 'cv-filter-templates',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Dialog, YamlPane],
  styles: `
    .entry {
      display: flex;
      align-items: flex-start;
      gap: 6px;
      padding: 0;
    }
    .entry.active {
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
    <section class="card">
      <h3>Filters</h3>
      @for (entry of filters.entries(); track entry.id) {
        <div class="card entry" [class.active]="filters.applied() === entry.id">
          <button type="button" class="load" title="Show what this filter keeps" [disabled]="filters.busy()" (click)="filters.load(entry.id)">
            <strong>{{ entry.name }}</strong>
            @if (entry.description) {
              <span class="muted">{{ entry.description }}</span>
            }
          </button>
          <button type="button" class="edit" title="The yaml of this filter" (click)="edit(entry.id)">✎ Edit</button>
        </div>
      } @empty {
        <p class="muted">{{ filters.unreachable() ? 'The code-parser server is unreachable.' : 'No filter yet. Save the current view below.' }}</p>
      }
      <div class="row">
        <input #name class="grow" type="text" placeholder="Name of the filter" (keydown.enter)="capture(name)" />
        <button type="button" [disabled]="filters.busy()" title="Store what is shown as it is" (click)="capture(name)">Save</button>
      </div>
      @if (!editing() && filters.message(); as message) {
        <p [class]="message.kind">{{ message.text }}</p>
      }
    </section>

    @if (editing()) {
      <cv-dialog [title]="'Filter · ' + filters.selected()" (closed)="editing.set(false)">
        <cv-yaml-pane [source]="filters" />
      </cv-dialog>
    }
  `,
})
export class FilterTemplates {
  protected readonly filters = inject(FilterCatalogService);
  protected readonly editing = signal(false);

  constructor() {
    if (!this.filters.loaded()) void this.filters.refresh();
  }

  protected async edit(id: string): Promise<void> {
    await this.filters.select(id);
    this.editing.set(this.filters.selected() === id);
  }

  protected capture(input: HTMLInputElement): void {
    void this.filters.capture(input.value).then(() => {
      if (this.filters.message()?.kind === 'ok') input.value = '';
    });
  }
}

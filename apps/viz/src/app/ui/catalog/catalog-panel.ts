import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';

import { CatalogService } from '../../services/catalog.service';
import { LayoutService } from '../../services/layout.service';
import { SceneService } from '../../services/scene.service';
import { TabsService } from '../../services/tabs.service';

/** Lists the projects; a click opens one in a tab, "Import" adds one, the cross removes one. */
@Component({
  selector: 'cv-catalog-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe],
  template: `
    <div class="catalog-search">
      <h3>Projects</h3>
      <button type="button" class="primary" title="Import a code base as a project" (click)="layout.parseOpen.set(true)">＋ Import</button>
    </div>
    <div class="catalog-search">
      <input
        type="search"
        placeholder="Filter by name, language, revision"
        [value]="catalog.query()"
        (input)="catalog.query.set($any($event.target).value)"
      />
      <button type="button" title="Reload the projects" (click)="catalog.refresh()">🔄</button>
    </div>
    @if (failure()) {
      <p class="error-text">{{ failure() }}</p>
    }
    @for (entry of catalog.visible(); track entry.id) {
      <div class="catalog-row">
      <button
        type="button"
        class="card catalog-entry"
        [class.open]="tabs.find(entry.id) !== undefined"
        [class.active]="tabs.activeId() === entry.id"
        (click)="scene.openProject(entry.id, entry.name)"
      >
        <strong>{{ entry.name }}</strong>
        <span class="tags">
          @for (language of entry.languages; track language) {
            <span class="tag">{{ language }}</span>
          }
        </span>
        <span class="muted">{{ entry.nodes }} nodes · {{ entry.edges }} edges@if (entry.refreshing || entry.stale) { · <em>updating to the new format…</em> }</span>
        @if (entry.generatedAt) {
          <span class="muted">{{ entry.generatedAt | date: 'short' }}@if (entry.revision) { · {{ entry.revision }} }</span>
        }
      </button>
      <button type="button" class="catalog-remove" title="Remove this project from the list" (click)="remove(entry.id, entry.name)">×</button>
      </div>
    } @empty {
      <p class="muted">
        @if (!catalog.loaded()) {
          Loading…
        } @else if (catalog.unreachable()) {
          The code-parser server is unreachable: start it with <code>just api</code>, or set its address in Settings › Server connection.
        } @else {
          No project found. Use <strong>Import</strong> to add one.
        }
      </p>
    }
  `,
})
export class CatalogPanel {
  protected readonly catalog = inject(CatalogService);
  protected readonly scene = inject(SceneService);
  protected readonly tabs = inject(TabsService);
  protected readonly layout = inject(LayoutService);

  protected readonly failure = signal('');

  protected async remove(id: string, name: string): Promise<void> {
    if (!confirm(`Remove "${name}" from the projects? Its parsed graph and settings are deleted; the code is untouched.`)) return;
    this.failure.set('');
    try {
      await this.catalog.remove(id);
      this.scene.closeTab(id);
    } catch (error) {
      this.failure.set(`Could not remove "${name}": ${(error as { error?: string; message?: string }).error || (error as Error).message}`);
    }
  }
}

import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';

import { CatalogService } from '../../services/catalog.service';
import { SceneService } from '../../services/scene.service';
import { TabsService } from '../../services/tabs.service';
import { ParseDialog } from './parse-dialog';

/** Lists the graphs of the catalogue; a click opens one in a tab, "Parse" adds one. */
@Component({
  selector: 'cv-catalog-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ParseDialog, DatePipe],
  template: `
    <div class="catalog-search">
      <h3>Catalogue</h3>
      <button type="button" class="primary" title="Parse a code base into the catalogue" (click)="parsing.set(true)">＋ Parse</button>
    </div>
    <cv-parse-dialog [(open)]="parsing" />
    <div class="catalog-search">
      <input
        type="search"
        placeholder="Filter by name, language, revision"
        [value]="catalog.query()"
        (input)="catalog.query.set($any($event.target).value)"
      />
      <button type="button" title="Reload the catalogue" (click)="catalog.refresh()">🔄</button>
    </div>
    @for (entry of catalog.visible(); track entry.id) {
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
          @if (entry.format === 'legacy') {
            <span class="tag" title="Legacy relation.json project">v1</span>
          }
        </span>
        <span class="muted">{{ entry.nodes }} nodes · {{ entry.edges }} edges</span>
        @if (entry.generatedAt) {
          <span class="muted">{{ entry.generatedAt | date: 'short' }}@if (entry.revision) { · {{ entry.revision }} }</span>
        }
      </button>
    } @empty {
      <p class="muted">
        @if (!catalog.loaded()) {
          Loading…
        } @else if (catalog.unreachable()) {
          The code-parser server is unreachable: start it with <code>just api</code>.
        } @else {
          No graph found. Use <strong>Parse</strong> to add one.
        }
      </p>
    }
  `,
})
export class CatalogPanel {
  protected readonly catalog = inject(CatalogService);
  protected readonly scene = inject(SceneService);
  protected readonly tabs = inject(TabsService);
  protected readonly parsing = signal(false);
}

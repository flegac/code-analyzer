import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { CatalogService } from '../../services/catalog.service';
import { SceneService } from '../../services/scene.service';
import { TabsService } from '../../services/tabs.service';
import { AnalyzeForm } from './analyze-form';

/** Lists the graphs of `data/projects`; a click opens one in a tab. */
@Component({
  selector: 'cv-catalog-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AnalyzeForm, DatePipe],
  template: `
    <h3>Catalogue</h3>
    <cv-analyze-form />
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
      <p class="muted">{{ catalog.loaded() ? 'No graph found. Run "just parse".' : 'Loading…' }}</p>
    }
  `,
})
export class CatalogPanel {
  protected readonly catalog = inject(CatalogService);
  protected readonly scene = inject(SceneService);
  protected readonly tabs = inject(TabsService);
}

import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';

import { rowsOf, type Row } from '../../core/architecture/explorer';
import { type Element, elementsOf, type Followed, mostUsed } from '../../core/architecture/follow';
import type { SourceFiles } from '../../core/architecture/sources';
import { baseName } from '../../core/architecture/sources';
import type { CodeGraph } from '../../core/graph/code-graph';
import { ViewsService } from '../../services/views.service';
import { DRAWING_STYLES } from './drawing-styles';

/** The most names a list shows. */
const SHOWN = 60;

/** Beside the architecture: the code as a tree to browse, and the usages of the element picked in it. */
@Component({
  selector: 'cv-explorer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bar">
      <input type="search" placeholder="Search a type, a field or a function" [value]="query()" (input)="query.set($any($event.target).value)" />
    </div>
    <div class="list tree">
      @if (query()) {
        @for (one of found(); track one.id) {
          <button type="button" class="item" [title]="one.file" (click)="pick(one.id)">
            <span class="kind">{{ one.kind }}</span>{{ one.name }}<span class="note">{{ short(one.file) }}</span>
          </button>
        } @empty {
          <p class="note">Nothing found.</p>
        }
      } @else {
        @for (row of rows(); track row.kind + ' ' + row.id) {
          <div class="line" [class.on]="row.id === views.element()" [style.padding-left.rem]="row.depth * 0.8">
            <button type="button" class="caret" [class.none]="!row.expandable" (click)="expand(row)">{{ row.expanded ? '▾' : '▸' }}</button>
            <button type="button" class="name" [title]="row.id" (click)="activate(row)">
              @if (row.kind !== 'folder' && row.kind !== 'file') { <span class="kind">{{ row.kind }}</span> }
              {{ row.name }}
            </button>
            @if (row.kind === 'folder') {
              <button type="button" class="action" title="What the rest of the code uses of this folder, and what it needs" (click)="views.showInterface(row.id)">Interface</button>
            }
          </div>
        }
      }
    </div>
    @if (followed(); as usages) {
      <header class="selected">
        <strong [title]="usages.center.file"><span class="kind">{{ usages.center.kind }}</span> {{ usages.center.name }}</strong>
        <button type="button" title="Close the usages" (click)="views.clear()">×</button>
      </header>
      <div class="bar">
        @if (views.history().length > 0) {
          <button type="button" (click)="views.back()">← Back</button>
        }
        <label>Steps
          <select class="depth" (change)="views.depth.set(+$any($event.target).value)">
            @for (steps of [1, 2, 3]; track steps) {
              <option [value]="steps" [selected]="steps === views.depth()">{{ steps }}</option>
            }
          </select>
        </label>
      </div>
      <div class="list usages">
        @for (side of sides(); track side.key) {
          <h4 [class]="side.key">{{ side.title }}</h4>
          @for (level of side.levels; track $index) {
            @if ($index > 0) { <h5>… through {{ $index }} more</h5> }
            @for (one of level.slice(0, shown); track one.id) {
              <button type="button" class="item" [title]="one.file" (click)="pick(one.id)">
                <span class="kind">{{ one.kind }}</span>{{ one.name }}<span class="note">{{ short(one.file) }}</span>
              </button>
            }
            @if (level.length > shown) { <p class="note">and {{ level.length - shown }} more</p> }
          } @empty {
            <p class="note">Nothing found in the graph.</p>
          }
        }
      </div>
    } @else if (!query()) {
      <div class="list usages">
        <h4>Most used</h4>
        @for (one of most(); track one.id) {
          <button type="button" class="item" [title]="one.file" (click)="pick(one.id)">
            <span class="kind">{{ one.kind }}</span>{{ one.name }}<span class="note">{{ short(one.file) }}</span>
          </button>
        }
      </div>
    }
  `,
  styles: [
    DRAWING_STYLES,
    `
      :host { position: static; flex: 0 0 min(22rem, 45%); border-right: 1px solid #2c3a66; min-height: 0; }
      .bar input { flex: 1; min-width: 0; }
      .bar .depth { min-width: 4rem; }
      .list { overflow: auto; padding: 0 0.6rem 0.6rem; min-height: 0; scrollbar-width: thin; scrollbar-color: #2c3a66 transparent; }
      .tree { flex: 1 1 55%; }
      .usages { flex: 1 1 45%; }
      .line { display: flex; align-items: baseline; border-radius: 4px; }
      .line:hover { background: #1b2440; }
      .line.on { background: #f4d03f33; }
      .line button { border: 0; background: none; color: inherit; font: inherit; cursor: pointer; padding: 0.15rem 0.25rem; }
      .line .caret { flex: none; width: 1.2rem; color: #8a94a6; }
      .line .caret.none { visibility: hidden; }
      .line .name { flex: 1; min-width: 0; text-align: left; overflow-wrap: anywhere; }
      .line .action { flex: none; color: #8a94a6; font-size: 0.72rem; visibility: hidden; }
      .line:hover .action, .line .action:focus-visible { visibility: visible; }
      .selected { display: flex; justify-content: space-between; gap: 0.5rem; padding: 0.5rem 0.9rem 0; border-top: 1px solid #2c3a66; overflow-wrap: anywhere; }
      h4.before { color: #ffa94d; }
      h4.after { color: #51cf66; }
    `,
  ],
})
export class ExplorerPanel {
  readonly graph = input.required<CodeGraph | null>();
  readonly sources = input.required<SourceFiles | null>();
  readonly followed = input.required<Followed | null>();

  protected readonly views = inject(ViewsService);
  protected readonly shown = SHOWN;
  protected readonly short = baseName;
  protected readonly query = signal('');

  private readonly elements = computed(() => {
    const [graph, sources] = [this.graph(), this.sources()];
    return graph && sources ? elementsOf(graph, sources) : [];
  });
  protected readonly rows = computed(() => {
    const sources = this.sources();
    return sources ? rowsOf(sources, this.elements(), this.views.opened()?.rows ?? new Set()) : [];
  });
  protected readonly most = computed(() => {
    const [graph, sources] = [this.graph(), this.sources()];
    return graph && sources ? mostUsed(graph, sources, this.elements()) : [];
  });
  protected readonly found = computed(() => {
    const query = this.query().toLowerCase();
    // the names starting with what is typed come first
    const rank = (one: Element): number => (one.name.toLowerCase().startsWith(query) ? 0 : 1);
    return this.elements().filter((one) => one.name.toLowerCase().includes(query)).sort((a, b) => rank(a) - rank(b) || a.name.length - b.name.length).slice(0, SHOWN);
  });
  protected readonly sides = computed(() => {
    const followed = this.followed();
    if (!followed) return [];
    return (['before', 'after'] as const).map((key) => ({ key, title: followed.titles[key], levels: followed[key] }));
  });

  protected pick(id: string): void {
    this.views.select(id);
    this.query.set('');
  }

  /** A folder or a file is expanded, anything else has its usages shown. */
  protected activate(row: Row): void {
    if (row.kind === 'folder' || row.kind === 'file') this.expand(row);
    else this.pick(row.id);
  }

  protected expand(row: Row): void {
    this.views.opened.update((opened) => {
      if (!opened || !row.expandable) return opened;
      const rows = new Set(opened.rows);
      if (!rows.delete(row.id)) rows.add(row.id);
      return { ...opened, rows };
    });
  }
}

import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';

import { rowWindow } from '../../core/table/window';
import { GraphService } from '../../services/graph.service';
import { LayoutService } from '../../services/layout.service';
import { TableService } from '../../services/table.service';

const ROW_HEIGHT = 24;
const MIN_HEIGHT = 140;

/**
 * The nodes as raw data, docked under the graph: a search with column filters, sortable columns, sets of
 * nodes picked with the mouse (click, Ctrl-click, Shift-click) and what to do with them: set them apart in the
 * graph, move the camera to them, keep or drop them, copy their ids, export them.
 */
@Component({
  selector: 'cv-table-dock',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      flex: 0 0 auto;
      min-height: 0;
      background: #1b1e24;
      border-top: 1px solid var(--border);
    }
    .grip {
      height: 5px;
      cursor: ns-resize;
      background: transparent;
    }
    .grip:hover {
      background: var(--accent);
    }
    .bar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      padding: 4px 8px;
    }
    .search {
      flex: 1 1 280px;
      min-width: 160px;
    }
    .search.bad {
      outline: 1px solid #ff8a8a;
    }
    .count {
      white-space: nowrap;
    }
    .scroller {
      flex: 1;
      min-height: 0;
      overflow: auto;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: auto;
      font-size: 12px;
    }
    th {
      position: sticky;
      top: 0;
      z-index: 1;
      padding: 0 8px;
      height: 24px;
      text-align: left;
      white-space: nowrap;
      cursor: pointer;
      user-select: none;
      background: #262a32;
    }
    td {
      height: 24px;
      max-width: 420px;
      padding: 0 8px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    tr.row {
      cursor: default;
    }
    tr.row:hover td {
      background: rgba(255, 255, 255, 0.05);
    }
    tr.row.picked td {
      background: rgba(79, 140, 255, 0.3);
    }
    td.number {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .check {
      width: 28px;
      text-align: center;
    }
    .columns {
      position: relative;
    }
    .column-list {
      position: absolute;
      right: 0;
      bottom: 100%;
      z-index: 5;
      min-width: 180px;
      max-height: 260px;
      overflow: auto;
      padding: 4px 8px;
      background: #22252c;
      border: 1px solid var(--border);
      border-radius: 6px;
    }
    .column-list label {
      display: flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
    }
    .empty {
      padding: 12px;
    }
  `,
  template: `
    <div class="grip" title="Drag to resize" (pointerdown)="startResize($event)"></div>

    <div class="bar">
      <input
        class="search"
        [class.bad]="table.parsed().unknownColumns.length > 0"
        type="search"
        placeholder="Search: name, kind:function, fanIn>5, -test, file:&quot;a b&quot;, /regex/"
        [title]="help"
        [value]="table.query()"
        (input)="table.query.set($any($event.target).value)"
      />
      <span class="muted count">
        {{ table.visible().length }} of {{ table.rows().length }} · {{ table.selectedCount() }} picked
      </span>
      <button type="button" title="Pick every node matching the search" (click)="table.selectAllMatching()">Pick all</button>
      <button type="button" [disabled]="table.selectedCount() === 0" title="Fade every other node in the graph" (click)="table.highlight()">Highlight</button>
      <button type="button" [disabled]="table.selectedCount() === 0" title="Move the camera to the picked nodes" (click)="table.fit()">Fit</button>
      <button type="button" [disabled]="table.selectedCount() === 0" title="Add a filter keeping only the picked nodes" (click)="table.filterSelection('keep')">Keep only</button>
      <button type="button" [disabled]="table.selectedCount() === 0" title="Add a filter dropping the picked nodes" (click)="table.filterSelection('drop')">Drop</button>
      <button type="button" [disabled]="table.selectedCount() === 0" title="Copy the ids, one per line" (click)="table.copyIds()">Copy ids</button>
      <button type="button" title="Download the picked rows (or the rows shown) as csv" (click)="download()">CSV</button>
      <button type="button" [disabled]="table.selectedCount() === 0 && graphs.highlighted().size === 0" title="Forget the picked nodes and stop highlighting" (click)="table.clearSelection()">Clear</button>
      <span class="columns">
        <button type="button" title="Columns shown" (click)="columnsOpen.set(!columnsOpen())">Columns ▾</button>
        @if (columnsOpen()) {
          <div class="column-list">
            @for (column of table.columns(); track column) {
              <label>
                <input type="checkbox" [checked]="!table.hiddenColumns().has(column)" [disabled]="column === 'id'" (change)="table.toggleColumn(column)" />
                {{ column }}
              </label>
            }
          </div>
        }
      </span>
      <button type="button" title="Close the table" (click)="layout.toggleTable()">×</button>
    </div>
    @if (table.parsed().unknownColumns.length > 0) {
      <div class="bar muted">No such column: {{ table.parsed().unknownColumns.join(', ') }}</div>
    }

    <div #scroller class="scroller" (scroll)="scrollTop.set(scroller.scrollTop)">
      <table>
        <thead>
          <tr>
            <th class="check"><input type="checkbox" [checked]="table.allVisibleSelected()" (change)="table.toggleAllVisible()" title="Pick all the rows shown" /></th>
            @for (column of table.shownColumns(); track column) {
              <th (click)="table.sortBy(column)">
                {{ column }}
                @if (table.sort().column === column) {
                  {{ table.sort().ascending ? '▲' : '▼' }}
                }
              </th>
            }
          </tr>
        </thead>
        <tbody>
          @if (slice().before > 0) {
            <tr [style.height.px]="slice().before"></tr>
          }
          @for (row of shown(); track row['id']; let offset = $index) {
            <tr
              class="row"
              [class.picked]="table.selection().has($any(row['id']))"
              (click)="table.click(slice().from + offset, $event)"
              (dblclick)="table.show($any(row['id']))"
            >
              <td class="check"><input type="checkbox" [checked]="table.selection().has($any(row['id']))" (click)="$event.stopPropagation()" (change)="table.toggleRow(slice().from + offset)" /></td>
              @for (column of table.shownColumns(); track column) {
                <td [class.number]="isNumber(row[column])" [title]="'' + (row[column] ?? '')">{{ row[column] }}</td>
              }
            </tr>
          }
          @if (slice().after > 0) {
            <tr [style.height.px]="slice().after"></tr>
          }
        </tbody>
      </table>
      @if (table.visible().length === 0) {
        <p class="muted empty">{{ table.rows().length === 0 ? 'Open a graph to see its nodes.' : 'No node matches the search.' }}</p>
      }
    </div>
  `,
})
export class TableDock {
  protected readonly table = inject(TableService);
  protected readonly layout = inject(LayoutService);
  protected readonly graphs = inject(GraphService);

  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroller');
  protected readonly scrollTop = signal(0);
  private readonly viewport = signal(300);
  protected readonly columnsOpen = signal(false);

  protected readonly help =
    'Terms are separated by spaces and must all match. text: in the id or any text column. kind:func contains, kind=class exact, kind!=class not equal, fanIn>5 (also >= < <=). -term negates. /regex/i on the id. "two words" in quotes.';

  protected readonly slice = computed(() => rowWindow(this.scrollTop(), this.viewport(), ROW_HEIGHT, this.table.visible().length));
  protected readonly shown = computed(() => this.table.visible().slice(this.slice().from, this.slice().to));

  constructor() {
    afterNextRender(() => {
      const element = this.scroller().nativeElement;
      const observer = new ResizeObserver(() => this.viewport.set(element.clientHeight));
      observer.observe(element);
    });
  }

  protected isNumber(value: unknown): boolean {
    return typeof value === 'number';
  }

  protected download(): void {
    const url = URL.createObjectURL(new Blob([this.table.csv()], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'nodes.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  protected startResize(event: PointerEvent): void {
    const startY = event.clientY;
    const startHeight = this.layout.tableHeight();
    const move = (pointer: PointerEvent) => this.layout.tableHeight.set(Math.max(MIN_HEIGHT, Math.min(window.innerHeight * 0.8, startHeight + startY - pointer.clientY)));
    const stop = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', stop);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', stop);
  }
}

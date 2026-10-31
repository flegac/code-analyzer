import { Injectable, computed, inject, signal } from '@angular/core';

import { type Row, parseQuery } from '../core/table/query';
import { clickSelection, toggleAll } from '../core/table/selection';
import { toCsv } from '../core/table/csv';
import { CameraService } from './camera.service';
import { GraphService } from './graph.service';
import { PipelineService } from './pipeline.service';

export interface Sort {
  column: string;
  ascending: boolean;
}

/** The nodes of the graph as rows of a table: searched, sorted, and picked in sets that other views can act on. */
@Injectable({ providedIn: 'root' })
export class TableService {
  private readonly pipeline = inject(PipelineService);
  private readonly graphs = inject(GraphService);
  private readonly camera = inject(CameraService);

  readonly query = signal('');
  readonly sort = signal<Sort>({ column: 'id', ascending: true });
  readonly hiddenColumns = signal<ReadonlySet<string>>(new Set());
  readonly selection = signal<ReadonlySet<string>>(new Set());
  private anchor: number | null = null;

  /** Every column, `id` first. */
  readonly columns = computed(() => ['id', ...(this.pipeline.output()?.labels ?? [])]);
  readonly shownColumns = computed(() => this.columns().filter((column) => !this.hiddenColumns().has(column)));

  /** All the nodes the pipeline keeps. */
  readonly rows = computed<Row[]>(() => {
    const project = this.pipeline.output();
    if (!project) return [];
    const labels = project.labels;
    return project.graph.nodes.map((node) => ({ id: node.id, ...Object.fromEntries(labels.map((label) => [label, project.read(label, node.id)])) }));
  });

  readonly parsed = computed(() => parseQuery(this.query(), this.columns()));

  /** The rows matching the search, in the order chosen. */
  readonly visible = computed<Row[]>(() => {
    const { matches, isEmpty } = this.parsed();
    const rows = isEmpty ? [...this.rows()] : this.rows().filter(matches);
    const { column, ascending } = this.sort();
    const direction = ascending ? 1 : -1;
    return rows.sort((a, b) => direction * compare(a[column], b[column]));
  });

  readonly visibleIds = computed(() => this.visible().map((row) => String(row['id'])));
  readonly selectedCount = computed(() => this.selection().size);
  readonly allVisibleSelected = computed(() => this.visibleIds().length > 0 && this.visibleIds().every((id) => this.selection().has(id)));

  sortBy(column: string): void {
    this.sort.update((current) => ({ column, ascending: current.column === column ? !current.ascending : true }));
  }

  toggleColumn(column: string): void {
    this.hiddenColumns.update((hidden) => {
      const next = new Set(hidden);
      if (next.has(column)) next.delete(column);
      else next.add(column);
      return next;
    });
  }

  /** A click on the row at `index` of the rows shown. */
  click(index: number, event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): void {
    const mode = event.shiftKey ? 'range' : event.ctrlKey || event.metaKey ? 'toggle' : 'replace';
    this.selection.set(clickSelection(this.visibleIds(), this.selection(), index, this.anchor, mode));
    if (mode !== 'range') this.anchor = index;
  }

  toggleRow(index: number): void {
    this.click(index, { shiftKey: false, ctrlKey: true, metaKey: false });
  }

  toggleAllVisible(): void {
    this.selection.set(toggleAll(this.visibleIds(), this.selection()));
  }

  clearSelection(): void {
    this.selection.set(new Set());
    this.anchor = null;
    this.graphs.highlighted.set(new Set());
  }

  selectAllMatching(): void {
    this.selection.set(new Set(this.visibleIds()));
  }

  /** Sets the picked nodes apart in the graph: the others fade. */
  highlight(): void {
    this.graphs.highlighted.set(new Set(this.selection()));
  }

  stopHighlighting(): void {
    this.graphs.highlighted.set(new Set());
  }

  /** Moves the camera to the picked nodes. */
  fit(): void {
    const nodes = [...this.selection()].map((id) => this.graphs.findNode(id)).filter((node) => node !== undefined);
    const positioned = nodes.filter((node) => Number.isFinite(node.x + node.y + node.z));
    if (positioned.length === 0) return;
    const center = {
      x: positioned.reduce((sum, node) => sum + node.x, 0) / positioned.length,
      y: positioned.reduce((sum, node) => sum + node.y, 0) / positioned.length,
      z: positioned.reduce((sum, node) => sum + node.z, 0) / positioned.length,
    };
    const radius = Math.max(...positioned.map((node) => Math.hypot(node.x - center.x, node.y - center.y, node.z - center.z)), 20);
    this.camera.approach(center, radius * 2.5);
  }

  /** Shows the node of a row in the graph. */
  show(id: string): void {
    const node = this.graphs.findNode(id);
    if (!node) return;
    this.camera.focusOn(node);
    this.graphs.select(node);
  }

  /** Keeps only the picked nodes in the graph, or drops them, as a filter that can be edited or removed afterwards. */
  filterSelection(mode: 'keep' | 'drop'): void {
    const ids = [...this.selection()];
    if (ids.length === 0) return;
    this.pipeline.add('nodes-by-id', { mode, ids });
    this.clearSelection();
  }

  async copyIds(): Promise<void> {
    await navigator.clipboard.writeText([...this.selection()].join('\n'));
  }

  /** The picked rows (all those shown when none is picked) as csv text. */
  csv(): string {
    const picked = this.selection();
    const rows = picked.size > 0 ? this.rows().filter((row) => picked.has(String(row['id']))) : this.visible();
    return toCsv(rows, this.shownColumns());
  }
}

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
}

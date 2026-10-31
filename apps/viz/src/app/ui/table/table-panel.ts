import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { FilterService } from '../../services/filter.service';
import { PipelineService } from '../../services/pipeline.service';

type Row = Record<string, unknown>;

@Component({
  selector: 'cv-table-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <table>
      <thead>
        <tr>
          @for (column of columns(); track column) {
            <th (click)="sortBy(column)">
              {{ column }}
              @if (sort().column === column) {
                {{ sort().ascending ? '▲' : '▼' }}
              }
            </th>
          }
        </tr>
      </thead>
      <tbody>
        @for (row of rows(); track row['module']) {
          <tr>
            @for (column of columns(); track column) {
              <td>{{ row[column] }}</td>
            }
          </tr>
        }
      </tbody>
    </table>
  `,
})
export class TablePanel {
  private readonly pipeline = inject(PipelineService);
  private readonly filter = inject(FilterService);

  protected readonly sort = signal({ column: 'module', ascending: true });

  protected readonly columns = computed(() => ['module', ...(this.pipeline.output()?.labels ?? [])]);

  protected readonly rows = computed<Row[]>(() => {
    const project = this.pipeline.output();
    const ids = this.filter.relation()?.nodes ?? [];
    const rows: Row[] = ids.map((id) => ({
      module: id,
      ...Object.fromEntries((project?.labels ?? []).map((label) => [label, project?.read(label, id)])),
    }));

    const { column, ascending } = this.sort();
    const direction = ascending ? 1 : -1;
    return rows.sort((a, b) => direction * compare(a[column], b[column]));
  });

  protected sortBy(column: string): void {
    this.sort.update((current) => ({
      column,
      ascending: current.column === column ? !current.ascending : true,
    }));
  }
}

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
}

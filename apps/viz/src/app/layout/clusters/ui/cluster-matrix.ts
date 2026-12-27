import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { dependencyMatrix } from '../operations/dependency-matrix';
import { type Area, areasOf, betweenItems } from '../../../views/operations/areas';
import { isUtilities } from '../../../views/operations/blocks/utilities';
import { ClusterStoreService } from '../services/cluster-store.service';
import { ClusterNavigationService } from '../services/cluster-navigation.service';
import { ClusterRelationsService } from '../services/cluster-relations.service';
import { LayoutService } from '../../../shell/services/layout.service';

/** Side of a cell and room for the names, in pixels. */
const CELL = 16;
const NAMES = 170;
const HEAD = 24;

interface Cell {
  row: string;
  column: string;
  x: number;
  y: number;
  uses: number;
  opacity: number;
  /** Below the diagonal: it goes against the flow, so it is part of a cycle. */
  back: boolean;
}

/** The uses between the clusters as a table beside the 3D view, and the card of the cluster picked in it. */
@Component({
  selector: 'cv-cluster-matrix',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <strong>Dependency matrix</strong>
      <span class="hint">A row uses a column. <span class="back">Red</span>: against the flow, part of a cycle.</span>
      @if (areas()) {
        <label title="Group the clusters that exchange most; a click on a group opens it">
          <input type="checkbox" [checked]="grouped()" (change)="grouped.set(!grouped())" /> Group
        </label>
      }
      @if (opened() !== null && grouped()) {
        <button type="button" (click)="opened.set(null)">Close the group</button>
      }
      <button type="button" title="Close" (click)="layout.matrixOpen.set(false)">×</button>
    </header>
    <div class="grid">
      <svg [attr.width]="width()" [attr.height]="height()">
        @for (row of rows(); track row.key; let index = $index) {
          <g class="name" [class.picked]="row.key === picked()" (click)="pick(row.key)">
            <text [attr.x]="names - 6" [attr.y]="head + index * cell + cell - 4" text-anchor="end">{{ row.label }} {{ index + 1 }}</text>
          </g>
          <text class="number" [attr.x]="names + index * cell + cell / 2" [attr.y]="head - 6" text-anchor="middle">{{ index + 1 }}</text>
          <rect class="self" [attr.x]="names + index * cell" [attr.y]="head + index * cell" [attr.width]="cell - 1" [attr.height]="cell - 1" />
        }
        @for (one of cells(); track one.row + '/' + one.column) {
          <rect class="use" [class.back]="one.back" [attr.x]="one.x" [attr.y]="one.y" [attr.width]="cell - 1" [attr.height]="cell - 1" [style.fill-opacity]="one.opacity" (click)="pickPair(one)">
            <title>{{ labelOf(one.row) }} uses {{ labelOf(one.column) }}: {{ one.uses }}</title>
          </rect>
        }
      </svg>
      @if (rows().length === 0) {
        <p>No use between clusters in this view.</p>
      }
    </div>
    @if (card(); as card) {
      <section class="card">
        <h4>{{ card.label }} <small>{{ card.size }} elements</small></h4>
        <p><b>Main:</b> {{ card.main.join(', ') || '—' }}</p>
        <p><b class="uses">Uses:</b> {{ card.uses.join(', ') || 'nothing' }}</p>
        <p><b class="used">Used by:</b> {{ card.usedBy.join(', ') || 'nothing' }}</p>
      </section>
    }
  `,
  styles: [
    `
      :host {
        position: absolute;
        inset: 0 auto 0 0;
        width: min(52%, 46rem);
        display: flex;
        flex-direction: column;
        background: #12141cf5;
        border-right: 1px solid #ffffff22;
        font-size: 0.75rem;
        z-index: 5;
      }
      header {
        display: flex;
        gap: 0.6rem;
        align-items: center;
        padding: 0.4rem 0.6rem;
      }
      header .hint {
        flex: 1;
        opacity: 0.7;
      }
      span.back {
        color: #ff6b6b;
      }
      .grid {
        flex: 1;
        overflow: auto;
      }
      text {
        fill: #cfd3e0;
        font-size: 11px;
      }
      .number {
        opacity: 0.6;
        font-size: 8px;
      }
      .name {
        cursor: pointer;
      }
      .name.picked text {
        fill: #ff9f43;
        font-weight: 700;
      }
      .self {
        fill: #ffffff14;
      }
      .use {
        fill: #5c9bff;
        cursor: pointer;
      }
      .use.back {
        fill: #ff6b6b;
      }
      .card {
        border-top: 1px solid #ffffff22;
        padding: 0.4rem 0.6rem;
        max-height: 35%;
        overflow: auto;
      }
      .card h4,
      .card p {
        margin: 0.2rem 0;
      }
      .uses {
        color: #ff9f43;
      }
      .used {
        color: #4dd0e1;
      }
    `,
  ],
})
export class ClusterMatrix {
  protected readonly layout = inject(LayoutService);
  private readonly navigation = inject(ClusterNavigationService);
  private readonly relations = inject(ClusterRelationsService);
  private readonly store = inject(ClusterStoreService);

  protected readonly cell = CELL;
  protected readonly names = NAMES;
  protected readonly head = HEAD;
  protected readonly picked = signal<string | null>(null);
  /** Many clusters are read a group at a time: the groups, and the one that is open. */
  protected readonly grouped = signal(true);
  protected readonly opened = signal<string | null>(null);

  private readonly entries = computed(() => new Map(this.store.clusters().map((entry) => [entry.key, entry])));
  private readonly exchanges = computed(() => {
    this.entries();
    this.store.linkRevision();
    return this.relations.exchanges();
  });
  protected readonly areas = computed(() => areasOf(this.exchanges(), (key) => this.entries().get(key)?.size ?? 0));
  /** The closed groups, by their id. */
  private readonly closedAreas = computed((): ReadonlyMap<string, Area> => new Map(this.grouped() ? (this.areas() ?? []).filter((area) => area.id !== this.opened()).map((area) => [area.id, area]) : []));
  private readonly matrix = computed(() => {
    const itemOf = new Map(this.exchanges().flatMap(({ from, to }) => [[from, from], [to, to]]));
    for (const [id, area] of this.closedAreas()) for (const member of area.members) itemOf.set(member, id);
    return dependencyMatrix(betweenItems(this.exchanges(), itemOf), isUtilities, new Set(itemOf.values()));
  });
  protected readonly rows = computed(() => this.matrix().order.map((key) => ({ key, label: this.labelOf(key) })));
  protected readonly width = computed(() => NAMES + this.rows().length * CELL);
  protected readonly height = computed(() => HEAD + this.rows().length * CELL);

  protected readonly cells = computed((): Cell[] => {
    const { order, uses, max } = this.matrix();
    const found: Cell[] = [];
    order.forEach((row, y) =>
      order.forEach((column, x) => {
        const count = uses(row, column);
        // a single use still shows: shades go by the order of magnitude
        if (count > 0) found.push({ row, column, x: NAMES + x * CELL, y: HEAD + y * CELL, uses: count, opacity: 0.25 + (0.75 * Math.log1p(count)) / Math.log1p(max), back: x < y });
      }),
    );
    return found;
  });

  protected readonly card = computed(() => {
    const key = this.picked();
    const entry = key === null ? undefined : this.entries().get(key);
    if (key === null || !entry) return null;
    const { order, uses } = this.matrix();
    const ranked = (count: (other: string) => number): string[] =>
      order
        .filter((other) => count(other) > 0)
        .sort((a, b) => count(b) - count(a))
        .slice(0, 8)
        .map((other) => `${this.labelOf(other)} (${count(other)})`);
    return { label: entry.label, size: entry.size, main: this.store.mainMembers(key, 6), uses: ranked((other) => uses(key, other)), usedBy: ranked((other) => uses(other, key)) };
  });

  protected labelOf(key: string): string {
    const area = this.closedAreas().get(key);
    if (area) return `▸ ${this.labelOf(area.members[0])} +${area.members.length - 1}`;
    return this.entries().get(key)?.label ?? key.split('\u0000')[0];
  }

  /** Shows the card of a cluster and brings the 3D view to it. */
  protected pick(key: string): void {
    if (this.closedAreas().has(key)) {
      this.picked.set(null);
      this.opened.set(key);
      return;
    }
    this.picked.set(key);
    this.store.checked.set(new Set());
    this.navigation.select(key);
  }

  /** Shows both ends of a cell in the 3D view, with the links between them. */
  protected pickPair({ row, column }: Cell): void {
    const clustersOf = (key: string): readonly string[] => this.closedAreas().get(key)?.members ?? [key];
    this.picked.set(this.closedAreas().has(row) ? null : row);
    this.store.checked.set(new Set([...clustersOf(row), ...clustersOf(column)]));
    this.navigation.fitChecked();
  }
}

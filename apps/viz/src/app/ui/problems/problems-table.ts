import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';

import { LEVELS, type Level, type ShownFinding } from '../../core/problems/report';
import { problemColor } from '../../core/problems/problem-color';
import { CameraService } from '../../services/camera.service';
import { GraphService } from '../../services/graph.service';
import { LayoutService } from '../../services/layout.service';
import { ProblemService } from '../../services/problem.service';
import { InfoIcon } from '../info/info-icon';

const PAGE = 200;

/**
 * What the audit of the project found, heaviest first: one row per finding with its weight, its code, the rule, what it
 * is about and why. The rows can be cut by level, by code and by words; a click goes to the node.
 */
@Component({
  selector: 'cv-problems-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InfoIcon],
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      flex: 0 0 auto;
      height: 300px;
      min-height: 0;
      background: #1b1e24;
      border-top: 1px solid var(--border);
    }
    .bar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      padding: 4px 8px;
    }
    .bar .grow {
      flex: 1 1 220px;
      min-width: 140px;
    }
    .level {
      border-width: 2px;
    }
    .level.off {
      opacity: 0.4;
    }
    .scroller {
      flex: 1;
      min-height: 0;
      overflow: auto;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
    }
    th {
      position: sticky;
      top: 0;
      padding: 0 8px;
      height: 24px;
      text-align: left;
      white-space: nowrap;
      background: #262a32;
    }
    td {
      height: 24px;
      max-width: 520px;
      padding: 0 8px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    tbody tr {
      cursor: pointer;
    }
    tbody tr:hover {
      background: rgba(79, 140, 255, 0.16);
    }
    .chip {
      display: inline-block;
      min-width: 2.6rem;
      padding: 0 0.3rem;
      border-radius: 4px;
      color: #14161c;
      text-align: center;
      font-weight: 600;
    }
    .code {
      font-family: monospace;
    }
    .muted {
      opacity: 0.65;
    }
  `,
  template: `
    <div class="bar">
      <strong>Problems</strong>
      <cv-info topic="problemsTable" />
      <span class="muted">{{ problems.notionLabel() }} reading</span>
      @for (level of levels; track level) {
        <button type="button" class="level" [class.off]="!shownLevels().has(level)" [title]="'Show or hide the ' + level + ' findings'" (click)="toggle(level)">
          {{ level }} {{ count(level) }}
        </button>
      }
      <select [value]="code()" (change)="code.set($any($event.target).value)" title="Only the findings of one rule">
        <option value="">all rules</option>
        @for (rule of rules(); track rule.code) {
          <option [value]="rule.code">{{ rule.code }} · {{ rule.title }}</option>
        }
      </select>
      <input class="grow" type="text" placeholder="Filter by words (node, message, rule)…" (input)="words.set($any($event.target).value)" />
      <span class="muted">{{ rows().length }} of {{ total() }}</span>
      <button type="button" title="Close the table" (click)="layout.toggleProblemsTable()">✕</button>
    </div>
    @if (problems.status() === 'unavailable') {
      <p class="muted" style="padding: 0 8px">{{ problems.message() }}</p>
    } @else if (problems.status() === 'loading') {
      <p class="muted" style="padding: 0 8px">The parser is auditing the graph…</p>
    }
    <div class="scroller">
      <table>
        <thead>
          <tr>
            <th title="0.0 correct, 1.0 a problem">Weight <cv-info topic="weight" /></th>
            <th>Level</th>
            <th>Code</th>
            <th>Rule</th>
            <th>About</th>
            <th>Why</th>
          </tr>
        </thead>
        <tbody>
          @for (row of visible(); track $index) {
            <tr (click)="show(row)" [title]="subject(row)">
              <td><span class="chip" [style.background]="color(row.weight)">{{ row.weight.toFixed(2) }}</span></td>
              <td>{{ row.level }}</td>
              <td class="code">{{ row.code }}</td>
              <td>{{ row.title }}</td>
              <td>{{ subject(row) }}</td>
              <td class="muted">{{ row.message }}</td>
            </tr>
          }
        </tbody>
      </table>
      @if (rows().length > visible().length) {
        <button type="button" style="margin: 6px 8px" (click)="shown.set(shown() + PAGE)">Show {{ PAGE }} more ({{ rows().length - visible().length }} left)</button>
      }
    </div>
  `,
})
export class ProblemsTable {
  protected readonly problems = inject(ProblemService);
  protected readonly layout = inject(LayoutService);
  private readonly graphs = inject(GraphService);
  private readonly camera = inject(CameraService);

  protected readonly levels = LEVELS;
  protected readonly PAGE = PAGE;
  protected readonly shownLevels = signal<ReadonlySet<Level>>(new Set(LEVELS));
  protected readonly code = signal('');
  protected readonly words = signal('');
  protected readonly shown = signal(PAGE);

  private readonly all = computed(() => this.problems.index()?.all() ?? []);
  protected readonly rules = computed(() => this.problems.report()?.rules ?? []);
  protected readonly total = computed(() => this.all().length);
  protected readonly rows = computed(() => {
    const levels = this.shownLevels();
    const code = this.code();
    const words = this.words().toLowerCase().split(/\s+/).filter(Boolean);
    return this.all().filter((row) => levels.has(row.level) && (code === '' || row.code === code) && words.every((word) => this.text(row).includes(word)));
  });
  protected readonly visible = computed(() => this.rows().slice(0, this.shown()));
  private readonly counts = computed(() => {
    const counts = new Map<Level, number>();
    for (const row of this.all()) counts.set(row.level, (counts.get(row.level) ?? 0) + 1);
    return counts;
  });

  constructor() {
    const release = this.problems.require();
    inject(DestroyRef).onDestroy(release);
  }

  protected count(level: Level): number {
    return this.counts().get(level) ?? 0;
  }

  protected toggle(level: Level): void {
    this.shownLevels.update((levels) => {
      const next = new Set(levels);
      if (!next.delete(level)) next.add(level);
      return next;
    });
    this.shown.set(PAGE);
  }

  protected color(weight: number): string {
    return problemColor(weight);
  }

  protected subject(row: ShownFinding): string {
    return row.subject.kind === 'node' ? short(row.subject.id) : `${short(row.subject.source)} → ${short(row.subject.target)} (${row.subject.edge})`;
  }

  /** Goes to the node of the finding: the user of a link. */
  protected show(row: ShownFinding): void {
    const id = row.subject.kind === 'node' ? row.subject.id : row.subject.source;
    const node = this.graphs.findNode(id);
    if (!node) return;
    this.graphs.select(node);
    this.camera.focusOn(node);
  }

  private text(row: ShownFinding): string {
    return `${row.code} ${row.title} ${this.subject(row)} ${row.message} ${row.level}`.toLowerCase();
  }
}

const short = (id: string): string => (id.includes('::') ? id.slice(id.indexOf('::') + 2) : id).split('/').slice(-2).join('/');

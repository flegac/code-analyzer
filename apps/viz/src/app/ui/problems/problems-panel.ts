import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';

import { GROUP_BYS, type GroupBy, PAGE, type ProblemRow, problemRows } from '../../core/problems/problem-rows';
import { LEVELS, type Level, type ShownFinding } from '../../core/problems/report';
import { problemColor } from '../../core/problems/problem-color';
import { subjectEnds, subjectLabel } from '../../core/problems/subject-label';
import { ProblemFocusService } from '../../services/problem-focus.service';
import { ProblemService } from '../../services/problem.service';
import { InfoIcon } from '../../shared/ui/info-icon';
import { PROBLEM_STYLES } from './problem-styles';

/**
 * What the audit of the project found, as the problems view of an IDE: the findings grouped by rule or by file, the
 * heaviest first, cut by level, by nodes or links and by words; a click on a finding goes to its node in the graph.
 */
@Component({
  selector: 'cv-problems-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InfoIcon],
  styles: PROBLEM_STYLES,
  template: `
    <div class="bar">
      <strong>Problems</strong>
      <cv-info topic="problemsTable" />
      <span class="muted">{{ problems.lensLabel() }}</span>
      <select [value]="groupBy()" (change)="setGroupBy($any($event.target).value)" title="How the findings are grouped">
        @for (option of groupBys; track option.id) {
          <option [value]="option.id" [selected]="option.id === groupBy()">{{ option.label }}</option>
        }
      </select>
      <button type="button" title="Open every group" [disabled]="groupBy() === 'none'" (click)="openAll()">Expand</button>
      <button type="button" title="Close every group" [disabled]="groupBy() === 'none'" (click)="open.set(emptySet)">Collapse</button>
    </div>
    <div class="bar">
      @for (level of levels; track level) {
        <button type="button" class="toggle" [class.off]="!shownLevels().has(level)" [title]="'Show or hide the ' + level + ' findings'" (click)="toggleLevel(level)">
          {{ level }} {{ count(level) }}
        </button>
      }
      <button type="button" class="toggle" [class.off]="!nodes()" title="Findings about a node" (click)="nodes.set(!nodes())">nodes</button>
      <button type="button" class="toggle" [class.off]="!links()" title="Findings about a link" (click)="links.set(!links())">links</button>
      <input class="grow" type="search" placeholder="Filter by words (node, message, rule)…" (input)="setWords($any($event.target).value)" />
    </div>
    @if (problems.status() === 'unavailable') {
      <p class="muted note">{{ problems.message() }}</p>
    } @else if (problems.status() === 'loading') {
      <p class="muted note">The parser is auditing the graph…</p>
    } @else if (rows().length === 0) {
      <p class="muted note">{{ total() === 0 ? 'No problem found.' : 'No finding matches the filters.' }}</p>
    }
    <div class="list" role="tree">
      @for (row of rows(); track row.key) {
        @switch (row.type) {
          @case ('group') {
            <div class="row group" role="treeitem" [attr.aria-expanded]="row.open" (click)="toggleGroup(row.key)">
              <span class="caret">{{ row.open ? '▾' : '▸' }}</span>
              <span class="chip" [style.background]="color(row.worst)">{{ row.worst.toFixed(2) }}</span>
              <span class="label">{{ row.label }}</span>
              <span class="count">{{ row.count }}</span>
              <button type="button" class="locate" [class.on]="located() === row.key" title="Show all of them in the graph" (click)="locate(row, $event)">◎</button>
            </div>
          }
          @case ('item') {
            <button type="button" class="row item" [class.nested]="groupBy() !== 'none'" role="treeitem" [title]="row.finding.message" (click)="show(row.finding)">
              <span class="chip" [style.background]="color(row.finding.weight)">{{ row.finding.weight.toFixed(2) }}</span>
              <span class="label">
                @if (groupBy() !== 'rule') {
                  <span class="code">{{ row.finding.code }}</span>
                }
                {{ subject(row.finding) }}
                <span class="muted">{{ row.finding.message }}</span>
              </span>
            </button>
          }
          @case ('more') {
            <button type="button" class="row more" (click)="more(row)">Show {{ page }} more ({{ row.left }} left)</button>
          }
        }
      }
    </div>
  `,
})
export class ProblemsPanel {
  protected readonly problems = inject(ProblemService);
  private readonly focus = inject(ProblemFocusService);

  protected readonly groupBys = GROUP_BYS;
  protected readonly levels = LEVELS;
  protected readonly page = PAGE;
  protected readonly emptySet: ReadonlySet<string> = new Set();
  protected readonly groupBy = signal<GroupBy>('rule');
  protected readonly shownLevels = signal<ReadonlySet<Level>>(new Set(LEVELS));
  protected readonly nodes = signal(true);
  protected readonly links = signal(true);
  protected readonly words = signal('');
  protected readonly open = signal<ReadonlySet<string>>(this.emptySet);
  protected readonly located = signal<string | null>(null);
  private readonly asked = signal<ReadonlyMap<string, number>>(new Map());

  private readonly all = computed(() => this.problems.index()?.all() ?? []);
  protected readonly total = computed(() => this.all().length);
  protected readonly rows = computed<ProblemRow[]>(() =>
    problemRows(this.all(), this.groupBy(), { levels: this.shownLevels(), nodes: this.nodes(), links: this.links(), words: this.words() }, this.open(), this.asked()),
  );
  private readonly counts = computed(() => {
    const counts = new Map<Level, number>();
    for (const finding of this.all()) counts.set(finding.level, (counts.get(finding.level) ?? 0) + 1);
    return counts;
  });

  constructor() {
    const release = this.problems.require();
    inject(DestroyRef).onDestroy(() => {
      release();
      this.focus.clearHighlight();
    });
  }

  protected count(level: Level): number {
    return this.counts().get(level) ?? 0;
  }

  protected setGroupBy(by: GroupBy): void {
    this.groupBy.set(by);
    this.open.set(this.emptySet);
    this.asked.set(new Map());
  }

  protected setWords(words: string): void {
    this.words.set(words);
    this.asked.set(new Map());
  }

  protected toggleLevel(level: Level): void {
    this.shownLevels.update((levels) => {
      const next = new Set(levels);
      if (!next.delete(level)) next.add(level);
      return next;
    });
  }

  protected toggleGroup(key: string): void {
    this.open.update((open) => {
      const next = new Set(open);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  /** Brings the nodes of every finding of a group into view and dims the rest; a second click lets go. */
  protected locate(row: Extract<ProblemRow, { type: 'group' }>, event: Event): void {
    event.stopPropagation();
    if (this.located() === row.key) {
      this.located.set(null);
      this.focus.clearHighlight();
      return;
    }
    if (!this.focus.focusAll(row.subjects)) return;
    this.located.set(row.key);
    this.focus.highlight(row.subjects.flatMap(subjectEnds));
  }

  protected openAll(): void {
    this.open.set(new Set(this.rows().flatMap((row) => (row.type === 'group' ? [row.key] : []))));
  }

  protected more(row: Extract<ProblemRow, { type: 'more' }>): void {
    this.asked.update((asked) => new Map(asked).set(row.group, (asked.get(row.group) ?? 0) + PAGE));
  }

  protected color(weight: number): string {
    return problemColor(weight);
  }

  protected subject(finding: ShownFinding): string {
    return subjectLabel(finding.subject);
  }

  /** Goes to the node of the finding, or to the link it is about. */
  protected show(finding: ShownFinding): void {
    this.focus.focus(finding.subject);
  }
}

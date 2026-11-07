import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal } from '@angular/core';

import { type ErrorRow, errorRows } from '../../core/problems/error-rows';
import { problemColor } from '../../core/problems/problem-color';
import { subjectEnds, subjectLabel } from '../../core/problems/subject-label';
import { ProblemFocusService } from '../../services/problem-focus.service';
import { ProblemService } from '../../services/problem.service';

/**
 * The nodes and links in error as a list down the side, like the files: a row per rule, and under it what the rule found,
 * heaviest first. Picking a finding goes to its node or link and leaves the rest dim; picking a rule goes to all of it.
 */
@Component({
  selector: 'cv-errors-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      height: 100%;
      font-size: 12px;
    }
    .bar {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 4px 6px;
    }
    .bar input {
      flex: 1;
      min-width: 0;
    }
    .kind.off {
      opacity: 0.4;
    }
    .note {
      padding: 0 6px 4px;
    }
    .muted {
      opacity: 0.65;
    }
    .list {
      flex: 1;
      min-height: 0;
      overflow: auto;
      outline: none;
    }
    .row {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 2px 6px;
      cursor: pointer;
      white-space: nowrap;
      outline: none;
    }
    .row:hover {
      background: var(--hover, rgb(255 255 255 / 8%));
    }
    .row:focus-visible {
      box-shadow: inset 0 0 0 1px var(--accent, #4f8cff);
    }
    .row.current {
      background: var(--accent-soft, rgb(80 140 255 / 25%));
    }
    .item {
      padding-left: 28px;
    }
    .chevron {
      width: 10px;
      font-size: 9px;
      text-align: center;
      transition: transform 0.1s;
    }
    .open .chevron {
      transform: rotate(90deg);
    }
    .chip {
      min-width: 2.4rem;
      padding: 0 0.3rem;
      border-radius: 4px;
      color: #14161c;
      text-align: center;
      font-weight: 600;
    }
    .name {
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .more {
      margin: 2px 6px 2px 28px;
    }
  `,
  template: `
    <div class="bar">
      <input type="search" placeholder="Filter by words…" aria-label="Filter the errors" (input)="words.set($any($event.target).value)" />
      <button type="button" class="kind" [class.off]="!nodes()" title="Show or hide the errors about nodes" (click)="nodes.set(!nodes())">Nodes</button>
      <button type="button" class="kind" [class.off]="!links()" title="Show or hide the errors about links" (click)="links.set(!links())">Links</button>
    </div>
    <div class="note muted">{{ problems.notionLabel() }} reading · {{ findings().length }} errors</div>
    @if (problems.status() === 'unavailable') {
      <p class="note muted">{{ problems.message() }}</p>
    } @else if (problems.status() === 'loading') {
      <p class="note muted">The parser is auditing the graph…</p>
    }
    <div class="list" role="tree" aria-label="Errors of the project" tabindex="-1" (keydown)="keys($event)">
      @for (row of rows(); track row.key) {
        @switch (row.type) {
          @case ('group') {
            <div class="row group" role="treeitem" tabindex="0" [attr.data-key]="row.key" [attr.aria-expanded]="row.open" [class.open]="row.open" [class.current]="row.key === current()" [title]="row.title" (click)="pick(row)">
              <span class="chevron">▶</span>
              <span class="chip" [style.background]="color(row.worst)">{{ row.count }}</span>
              <span class="name">{{ row.code }} · {{ row.title }}</span>
            </div>
          }
          @case ('item') {
            <div class="row item" role="treeitem" tabindex="0" [attr.data-key]="row.key" [class.current]="row.key === current()" [title]="row.finding.message" (click)="pick(row)">
              <span class="chip" [style.background]="color(row.finding.weight)">{{ row.finding.weight.toFixed(2) }}</span>
              <span class="name">{{ label(row) }}</span>
            </div>
          }
          @case ('more') {
            <button type="button" class="more" (click)="more(row.code)">{{ row.left }} more…</button>
          }
        }
      } @empty {
        @if (problems.status() === 'ready') {
          <p class="note muted">No error to list.</p>
        }
      }
    </div>
  `,
})
export class ErrorsPanel {
  protected readonly problems = inject(ProblemService);
  private readonly focus = inject(ProblemFocusService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly words = signal('');
  protected readonly nodes = signal(true);
  protected readonly links = signal(true);
  protected readonly current = signal<string | null>(null);
  private readonly open = signal<ReadonlySet<string>>(new Set());
  private readonly shown = signal<ReadonlyMap<string, number>>(new Map());

  protected readonly findings = computed(() => this.problems.index()?.all() ?? []);
  protected readonly rows = computed(() => errorRows(this.findings(), { nodes: this.nodes(), links: this.links(), words: this.words() }, this.open(), this.shown()));

  constructor() {
    const release = this.problems.require();
    inject(DestroyRef).onDestroy(() => {
      release();
      this.focus.clearHighlight();
    });
  }

  protected color(weight: number): string {
    return problemColor(weight);
  }

  protected label(row: Extract<ErrorRow, { type: 'item' }>): string {
    return subjectLabel(row.finding.subject);
  }

  /** A finding goes to its node or link; a rule opens or closes, and goes to everything it found. */
  protected pick(row: Exclude<ErrorRow, { type: 'more' }>): void {
    this.current.set(row.key);
    if (row.type === 'item') {
      this.focus.focus(row.finding.subject);
      this.focus.highlight(subjectEnds(row.finding.subject));
      return;
    }
    const opening = !row.open;
    this.open.update((open) => {
      const next = new Set(open);
      if (!next.delete(row.key)) next.add(row.key);
      return next;
    });
    if (opening) this.showAll(row.code);
  }

  protected more(code: string): void {
    this.shown.update((shown) => new Map(shown).set(code, (shown.get(code) ?? 0) + 100));
  }

  /** Up and down move through the rows and go to each finding; right and left open and close a rule; enter picks. */
  protected keys(event: KeyboardEvent): void {
    const rows = this.rows().filter((row): row is Exclude<ErrorRow, { type: 'more' }> => row.type !== 'more');
    const at = rows.findIndex((row) => row.key === this.current());
    const row = rows[at];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = rows[Math.min(rows.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)))];
      if (next) this.step(next);
    } else if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && row?.type === 'group' && row.open === (event.key === 'ArrowLeft')) {
      event.preventDefault();
      this.pick(row);
    } else if (event.key === 'Enter' && row) {
      event.preventDefault();
      this.pick(row);
    }
  }

  private step(row: Exclude<ErrorRow, { type: 'more' }>): void {
    if (row.type === 'item') this.pick(row);
    else this.current.set(row.key);
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>(`[data-key="${row.key}"]`)?.focus({ preventScroll: false }));
  }

  private showAll(code: string): void {
    const subjects = this.findings().filter((finding) => finding.code === code).map((finding) => finding.subject);
    if (this.focus.focusAll(subjects)) this.focus.highlight(subjects.flatMap(subjectEnds));
  }
}

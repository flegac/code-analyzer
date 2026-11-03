import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, output } from '@angular/core';

import { NOTION_IDS, NOTION_LABELS, type NotionId, type ShownFinding } from '../../core/problems/report';
import { PROBLEM_GRADIENT, problemColor } from '../../core/problems/problem-color';
import { CameraService } from '../../services/camera.service';
import { GraphService } from '../../services/graph.service';
import { LayoutService } from '../../services/layout.service';
import { ProblemService } from '../../services/problem.service';
import { Dialog } from '../dialog/dialog';
import { InfoIcon } from '../info/info-icon';

const WORST = 10;

/** What the problem colours mean: how a weight is made, the rules of the audit with their codes, and the heaviest findings. */
@Component({
  selector: 'cv-problems-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Dialog, InfoIcon],
  styles: `
    .scale {
      height: 0.8rem;
      border-radius: 4px;
      margin: 0.3rem 0;
    }
    .ends {
      display: flex;
      justify-content: space-between;
      opacity: 0.75;
      font-size: 0.78rem;
    }
    .scroll {
      max-height: 68vh;
      overflow: auto;
      padding-right: 0.4rem;
    }
    .rule {
      margin: 0.5rem 0;
      padding: 0.4rem 0.6rem;
      border-left: 3px solid var(--border);
    }
    .rule h5 {
      margin: 0 0 0.2rem;
      font-size: 0.85rem;
    }
    .rule dl {
      display: grid;
      grid-template-columns: 6.5rem 1fr;
      gap: 0.15rem 0.6rem;
      margin: 0;
    }
    dt {
      opacity: 0.6;
    }
    dd {
      margin: 0;
    }
    .tag,
    .code {
      display: inline-block;
      margin-right: 0.4rem;
      padding: 0 0.4rem;
      border-radius: 8px;
      background: rgba(255, 255, 255, 0.12);
      font-size: 0.7rem;
      font-weight: 400;
    }
    .code {
      font-family: monospace;
    }
    .worst button {
      display: flex;
      align-items: baseline;
      gap: 0.6rem;
      width: 100%;
      margin: 0.15rem 0;
      text-align: left;
    }
    .chip {
      flex: none;
      min-width: 2.6rem;
      padding: 0 0.3rem;
      border-radius: 4px;
      color: #14161c;
      text-align: center;
      font-weight: 600;
    }
    .why {
      opacity: 0.7;
      font-size: 0.78rem;
    }
    select {
      margin-left: 0.4rem;
    }
  `,
  template: `
    <cv-dialog title="Design problems" (closed)="closed.emit()">
      <p>
        The parser audits the graph with a set of <strong>rules</strong>; each finding has a <strong>code</strong> (the letters tell the reading: DOP data
        oriented, ARC hierarchy, USE usage) and a <strong>weight</strong> from <strong>0.0</strong> (correct) to <strong>1.0</strong> (a design problem).
        Every node and link takes the weight of its findings, put together so that it never passes 1 (two findings of 0.5 make 0.75), and a node also takes
        half the weight of its worst link. The colours run from green through yellow and orange to red, so that warm colours mark where the design is wrong.
        Hover a node to read its findings; <em>View › Table of the problems</em> lists every finding, heaviest first.
      </p>
      <div class="scale" [style.background]="gradient"></div>
      <div class="ends"><span>0.0 correct</span><span>0.5</span><span>1.0 problem</span></div>
      <p class="why"><cv-info topic="weight" /> how a weight is made · <cv-info topic="problemLinks" /> links in error</p>

      <p>
        Judged as the
        <select [value]="problems.chosen() ?? ''" (change)="choose($any($event.target).value)">
          <option value="">reading of the filter ({{ problems.notionLabel() }})</option>
          @for (id of ids; track id) {
            <option [value]="id">{{ labels[id] }}</option>
          }
        </select>
        reading <cv-info topic="notions" />.
        <button type="button" (click)="openTable()">Open the table of the problems</button>
      </p>
      @if (problems.status() === 'loading') {
        <p class="why">The parser is auditing the graph…</p>
      } @else if (problems.status() === 'unavailable') {
        <p class="why">{{ problems.message() }}</p>
      }

      <div class="scroll">
        @if (worst().length > 0) {
          <h4>Heaviest findings now ({{ summary() }})</h4>
          <div class="worst">
            @for (entry of worst(); track $index) {
              <button type="button" (click)="show(entry)">
                <span class="chip" [style.background]="color(entry.weight)">{{ entry.weight.toFixed(2) }}</span>
                <span>
                  <span class="code">{{ entry.code }}</span><strong>{{ entry.title }}</strong>
                  <span class="why"> — {{ subject(entry) }}: {{ entry.message }}</span>
                </span>
              </button>
            }
          </div>
        }

        <h4>The rules of the {{ problems.notionLabel() }} reading</h4>
        @for (rule of rules(); track rule.code) {
          <div class="rule">
            <h5><span class="code">{{ rule.code }}</span>{{ rule.title }}<span class="tag">{{ rule.appliesTo === 'both' ? 'nodes and links' : rule.appliesTo }}</span></h5>
            <dl>
              <dt>Detects</dt>
              <dd>{{ rule.summary }}</dd>
              <dt>Why it is a problem</dt>
              <dd>{{ rule.why }}</dd>
              <dt>Weight</dt>
              <dd>{{ rule.weight }}</dd>
              <dt>Needs</dt>
              <dd>{{ rule.needs }}</dd>
            </dl>
          </div>
        } @empty {
          <p class="why">The rules appear once the parser has audited the project.</p>
        }
      </div>
    </cv-dialog>
  `,
})
export class ProblemsDialog {
  readonly closed = output<void>();

  protected readonly problems = inject(ProblemService);
  private readonly graphs = inject(GraphService);
  private readonly camera = inject(CameraService);
  private readonly layout = inject(LayoutService);

  protected readonly labels = NOTION_LABELS;
  protected readonly ids = NOTION_IDS;
  protected readonly gradient = `linear-gradient(to right, ${PROBLEM_GRADIENT.from}, ${problemColor(1 / 3)}, ${PROBLEM_GRADIENT.through}, ${PROBLEM_GRADIENT.to})`;

  protected readonly rules = computed(() => this.problems.report()?.rules ?? []);
  protected readonly worst = computed(() => (this.problems.index()?.all() ?? []).slice(0, WORST));
  protected readonly summary = computed(() => {
    const { findings, byLevel } = this.problems.report()?.summary ?? { findings: 0, byLevel: {} };
    return `${findings} in all, ${byLevel.critical ?? 0} critical, ${byLevel.high ?? 0} high`;
  });

  constructor() {
    const release = this.problems.require();
    inject(DestroyRef).onDestroy(release);
  }

  protected color(weight: number): string {
    return problemColor(weight);
  }

  protected subject(row: ShownFinding): string {
    const short = (id: string) => (id.includes('::') ? id.slice(id.indexOf('::') + 2) : id).split('/').slice(-2).join('/');
    return row.subject.kind === 'node' ? short(row.subject.id) : `${short(row.subject.source)} → ${short(row.subject.target)}`;
  }

  protected choose(value: string): void {
    this.problems.chosen.set(value === '' ? null : (value as NotionId));
  }

  protected openTable(): void {
    if (!this.layout.problemsTableVisible()) this.layout.toggleProblemsTable();
    this.closed.emit();
  }

  protected show(row: ShownFinding): void {
    const node = this.graphs.findNode(row.subject.kind === 'node' ? row.subject.id : row.subject.source);
    if (!node) return;
    this.graphs.select(node);
    this.camera.focusOn(node);
  }
}

import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';

import { NOTIONS, NOTION_IDS } from '../../core/problems/notions';
import { worstNodes } from '../../core/problems/evaluate';
import { PROBLEM_GRADIENT, problemColor } from '../../core/problems/problem-color';
import type { NotionId } from '../../core/problems/problem';
import { CameraService } from '../../services/camera.service';
import { GraphService } from '../../services/graph.service';
import { ProblemService } from '../../services/problem.service';
import { Dialog } from '../dialog/dialog';

const WORST = 10;
const BAD = 0.5;

/** What the problem colours mean: how a weight is made, every rule of every reading, and the nodes that weigh most. */
@Component({
  selector: 'cv-problems-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Dialog],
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
    .tag {
      display: inline-block;
      margin-left: 0.4rem;
      padding: 0 0.4rem;
      border-radius: 8px;
      background: rgba(255, 255, 255, 0.12);
      font-size: 0.7rem;
      font-weight: 400;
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
        Every node and every link gets a <strong>weight</strong> from <strong>0.0</strong> (correct) to <strong>1.0</strong> (a design problem). The
        colours run from green through yellow and orange to red, so that warm colours mark where the design is wrong. A weight is made of the
        <em>findings</em> of the rules below, put together so that it never passes 1 (two findings of 0.5 make 0.75); a node also takes half the weight of
        its worst link. Hover a node to read its findings.
      </p>
      <div class="scale" [style.background]="gradient"></div>
      <div class="ends"><span>0.0 correct</span><span>0.5</span><span>1.0 problem</span></div>

      <p>
        Judged as the
        <select [value]="problems.chosen() ?? ''" (change)="choose($any($event.target).value)">
          <option value="">reading of the filter ({{ problems.notion().label }})</option>
          @for (id of ids; track id) {
            <option [value]="id">{{ notions[id].label }}</option>
          }
        </select>
        reading. {{ problems.notion().summary }}
      </p>

      <div class="scroll">
        @if (worst().length > 0) {
          <h4>Heaviest nodes now ({{ bad() }} of {{ total() }} weigh {{ threshold }} or more)</h4>
          <div class="worst">
            @for (entry of worst(); track entry.id) {
              <button type="button" [title]="entry.id" (click)="show(entry.id)">
                <span class="chip" [style.background]="color(entry.verdict.weight)">{{ entry.verdict.weight.toFixed(2) }}</span>
                <span>
                  <strong>{{ short(entry.id) }}</strong>
                  <span class="why"> — {{ entry.verdict.findings[0].rule }}: {{ entry.verdict.findings[0].detail }}</span>
                </span>
              </button>
            }
          </div>
        } @else {
          <p class="why">Nothing weighs enough to list: the view holds no problem this reading can see.</p>
        }

        <h4>The rules of the {{ problems.notion().label }} reading</h4>
        @for (rule of problems.notion().rules; track rule.id) {
          <div class="rule">
            <h5>{{ rule.label }}<span class="tag">{{ rule.appliesTo === 'both' ? 'nodes and links' : rule.appliesTo }}</span></h5>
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
        }

        @for (id of others(); track id) {
          <details>
            <summary>The rules of the {{ notions[id].label }} reading ({{ notions[id].rules.length }})</summary>
            <p class="why">{{ notions[id].summary }}</p>
            @for (rule of notions[id].rules; track rule.id) {
              <div class="rule">
                <h5>{{ rule.label }}</h5>
                <dl>
                  <dt>Detects</dt>
                  <dd>{{ rule.summary }}</dd>
                  <dt>Weight</dt>
                  <dd>{{ rule.weight }}</dd>
                </dl>
              </div>
            }
          </details>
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

  protected readonly notions = NOTIONS;
  protected readonly ids = NOTION_IDS;
  protected readonly threshold = BAD;
  protected readonly gradient = `linear-gradient(to right, ${PROBLEM_GRADIENT.from}, ${problemColor(1 / 3)}, ${PROBLEM_GRADIENT.through}, ${PROBLEM_GRADIENT.to})`;

  protected readonly worst = computed(() => {
    const report = this.problems.report();
    return report ? worstNodes(report, WORST).filter((entry) => entry.verdict.weight >= 0.1) : [];
  });
  protected readonly total = computed(() => this.graphs.nodes().length);
  protected readonly bad = computed(() => [...(this.problems.report()?.nodes.values() ?? [])].filter((verdict) => verdict.weight >= BAD).length);
  protected readonly others = computed(() => this.ids.filter((id) => id !== this.problems.notionId()));

  protected color(weight: number): string {
    return problemColor(weight);
  }

  protected short(id: string): string {
    const afterFile = id.includes('::') ? id.slice(id.indexOf('::') + 2) : id;
    return afterFile.split('/').slice(-2).join('/');
  }

  protected choose(value: string): void {
    this.problems.chosen.set(value === '' ? null : (value as NotionId));
  }

  protected show(id: string): void {
    const node = this.graphs.findNode(id);
    if (!node) return;
    this.graphs.select(node);
    this.camera.focusOn(node);
  }
}

import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input } from '@angular/core';

import { problemColor } from '../../analysis/operations/problem-color';
import type { ShownFinding } from '../../analysis/operations/report';
import { nodeFacts, shortName } from '../nodes/node-tooltip';
import { GraphService } from '../../graph/services/graph.service';
import { ProblemFocusService } from '../../analysis/services/problem-focus.service';
import { ProblemService } from '../../analysis/services/problem.service';

const short = (id: string): string => shortName(id);

/** Everything known of the selected node, including what is wrong with it; each problem leads to the node or link it is about. */
@Component({
  selector: 'cv-node-details',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: block;
      font-size: 0.78rem;
    }
    header {
      display: flex;
      align-items: baseline;
      gap: 0.4rem;
    }
    header strong {
      flex: 1;
      overflow-wrap: anywhere;
    }
    .path {
      margin: 0.1rem 0 0;
      overflow-wrap: anywhere;
      opacity: 0.6;
    }
    h4 {
      margin: 0.6rem 0 0.2rem;
      font-size: 0.7rem;
      font-weight: 600;
      opacity: 0.65;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .row {
      display: flex;
      justify-content: space-between;
      gap: 0.8rem;
    }
    .row span:first-child {
      opacity: 0.75;
    }
    .row span:last-child {
      text-align: right;
      overflow-wrap: anywhere;
    }
    .problem {
      display: flex;
      gap: 0.5rem;
      width: 100%;
      margin: 0.15rem 0;
      padding: 0.2rem 0.3rem;
      text-align: left;
      border: 0;
      background: rgba(255, 255, 255, 0.05);
    }
    .problem:hover {
      background: rgba(255, 255, 255, 0.12);
    }
    .chip {
      flex: none;
      min-width: 2.4rem;
      padding: 0 0.3rem;
      border-radius: 4px;
      color: #14161c;
      font-weight: 600;
      text-align: center;
    }
    .code {
      font-family: monospace;
      opacity: 0.7;
    }
    .why {
      display: block;
      opacity: 0.75;
    }
  `,
  template: `
    @if (node(); as node) {
      <header>
        <strong [title]="node.id">{{ name() }}</strong>
        @if (kind(); as kind) {
          <span class="tag">{{ kind }}</span>
        }
        @if (nodeId() === null) {
          <button type="button" title="Unselect the node" (click)="graphs.select(null)">×</button>
        }
      </header>
      <p class="path">{{ node.id }}</p>

      @if (verdict(); as verdict) {
        <h4>Design problems · {{ verdict.weight.toFixed(2) }}</h4>
        @for (finding of verdict.findings; track $index) {
          <button type="button" class="problem" title="Show it in the graph" (click)="show(finding)">
            <span class="chip" [style.background]="color(finding.weight)">{{ finding.weight.toFixed(2) }}</span>
            <span>
              <span class="code">{{ finding.code }}</span> <strong>{{ finding.title }}</strong>
              <span class="why">{{ about(finding) }}</span>
            </span>
          </button>
        }
      }
      @for (section of sections(); track section.title) {
        <h4>{{ section.title }}</h4>
        @for (row of section.rows; track row.label) {
          <div class="row"><span>{{ row.label }}</span><span>{{ row.value }}</span></div>
        }
      }
    }
  `,
})
export class NodeDetails {
  protected readonly graphs = inject(GraphService);
  private readonly problems = inject(ProblemService);
  private readonly focus = inject(ProblemFocusService);

  /** The node to describe; the selected one when none is given. */
  readonly nodeId = input<string | null>(null);

  protected readonly node = computed(() => {
    const id = this.nodeId();
    return id === null ? this.graphs.selected() : (this.graphs.findNode(id) ?? null);
  });
  protected readonly name = computed(() => short(this.node()?.id ?? ''));
  protected readonly kind = computed(() => this.node()?.read<string>('kind') ?? null);
  protected readonly verdict = computed(() => {
    const node = this.node();
    return node ? this.problems.index()?.verdictOf(node.id) : undefined;
  });
  protected readonly sections = computed(() => {
    const node = this.node();
    if (!node) return [];
    const { usage, place, other } = nodeFacts({ info: node.readAll(), users: node.readList('relation.in').length, used: node.readList('relation.out').length });
    return [
      { title: 'Usage', rows: usage },
      { title: 'Where', rows: place },
      { title: 'Other', rows: other },
    ].filter((section) => section.rows.length > 0);
  });

  constructor() {
    // the audit is loaded for as long as a node is looked at, whether or not the colours are on
    const release = this.problems.require();
    inject(DestroyRef).onDestroy(release);
  }

  protected color(weight: number): string {
    return problemColor(weight);
  }

  /** What the finding says, and which link it is about when it is not about the node itself. */
  protected about(finding: ShownFinding): string {
    const { subject } = finding;
    return subject.kind === 'node' ? finding.message : `${short(subject.source)} → ${short(subject.target)} (${subject.edge}): ${finding.message}`;
  }

  protected show(finding: ShownFinding): void {
    this.focus.focus(finding.subject);
  }
}

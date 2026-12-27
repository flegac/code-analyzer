import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { HIGHLIGHTS, type HighlightGroup, highlightFits } from '../../core/highlights/highlight';
import { ProjectService } from '../../services/project.service';
import { HighlightService, NO_HIGHLIGHT } from '../../services/highlight.service';
import { DivergenceList } from './divergence-list';
import { InfoIcon } from '../../shared/ui/info-icon';
import { PANEL_STYLES } from '../../views/ui/panel-styles';
import { ProblemsDialog } from '../placement/problems-dialog';

const GROUPS: readonly HighlightGroup[] = ['Compare', 'Problems', 'Metrics'];

/** The aspect of the code to point at with the colours, from green (correct) to red (a problem): a kind of problem, or a measure. */
@Component({
  selector: 'cv-highlight-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DivergenceList, InfoIcon, ProblemsDialog],
  styles: [
    PANEL_STYLES,
    `
      :host {
        display: block;
      }
      .hint {
        margin: 0.3rem 0 0;
        color: var(--muted);
      }
      .rules {
        margin-top: 0.3rem;
      }
    `,
  ],
  template: `
    @if (explaining()) {
      <cv-problems-dialog (closed)="explaining.set(false)" />
    }
    <label class="picker">
      <span class="head">
        Highlight
        <cv-info heading="Highlight" text="Colours the code, or the tables of a data model, to point at one aspect: a kind of problem the audit finds, or a measure. Green is correct, red is a problem, on the nodes and cards and on the links. The view only decides where things stand." />
      </span>
      <select title="Colour the code by a problem or a measure" (change)="highlight.choose($any($event.target).value)">
        <option [value]="none" [selected]="highlight.current() === null">None: the colours of the style</option>
        @for (group of groups(); track group.name) {
          <optgroup [label]="group.name">
            @for (entry of group.entries; track entry.id) {
              <option [value]="entry.id" [selected]="entry.id === highlight.currentId()">{{ entry.name }}</option>
            }
          </optgroup>
        }
      </select>
    </label>
    @if (highlight.current(); as current) {
      <p class="hint">{{ current.description }}</p>
      @if (highlight.audit() !== null) {
        <button type="button" class="rules" title="How the problems are measured, rule by rule" (click)="explaining.set(true)">Rules…</button>
      }
      @if (current.measure.kind === 'divergence') {
        <cv-divergence-list />
      }
    }
  `,
})
export class HighlightPicker {
  protected readonly highlight = inject(HighlightService);
  protected readonly none = NO_HIGHLIGHT;
  protected readonly explaining = signal(false);

  private readonly projects = inject(ProjectService);

  /** The highlights made for what the project is a graph of: code, or a data model. */
  protected readonly groups = computed(() => {
    const domain = this.projects.domain();
    return GROUPS.map((name) => ({ name, entries: HIGHLIGHTS.filter((entry) => entry.group === name && highlightFits(entry, domain)) })).filter((group) => group.entries.length > 0);
  });
}

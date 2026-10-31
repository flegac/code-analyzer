import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';

import { AnalysisService } from '../../services/analysis.service';
import { DataSourceService } from '../../services/data-source.service';
import { CheckField } from '../fields/check-field';

const LANGUAGES = ['python', 'typescript', 'rust'] as const;

/** Adds an entry to the catalogue: parses a folder with code-parser. */
@Component({
  selector: 'cv-analyze-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField],
  template: `
    <details class="card" [open]="analysis.job() !== null">
      <summary>＋ Analyze a code base</summary>
      @if (source.apiAvailable()) {
        <label class="field stacked">
          <span class="field-label">Folder (absolute, or relative to the repository)</span>
          <input type="text" placeholder="../my-app" [value]="root()" (input)="root.set($any($event.target).value)" (keydown.enter)="run()" />
        </label>
        <label class="field stacked">
          <span class="field-label">Name (default: folder name)</span>
          <input type="text" [value]="name()" (input)="name.set($any($event.target).value)" (keydown.enter)="run()" />
        </label>
        <div class="multi">
          @for (language of languages; track language) {
            <cv-check [label]="language" [checked]="selected().includes(language)" (checkedChange)="toggle(language, $event)" />
          }
        </div>
        <label class="field stacked">
          <span class="field-label">Skip (globs, one per line)</span>
          <textarea rows="2" placeholder="tests/**" [value]="exclude()" (input)="exclude.set($any($event.target).value)"></textarea>
        </label>
        <button type="button" class="primary" [disabled]="analysis.busy() || !root().trim()" (click)="run()">
          {{ analysis.busy() ? 'Analyzing…' : 'Analyze' }}
        </button>
        @if (analysis.job(); as job) {
          <p class="muted step">
            {{ job.name }}: {{ job.status === 'running' ? 'running' : job.status === 'done' ? 'done, opened in a tab' : 'failed' }}
          </p>
          <pre class="log" [class.failed]="job.status === 'failed'">{{ job.log }}</pre>
        }
      } @else {
        <p class="muted">
          Analyses run through the code-parser server (Rust) started by <code>just viz</code> (or <code>just api</code>); this viewer cannot reach it.
        </p>
      }
    </details>
  `,
})
export class AnalyzeForm {
  protected readonly analysis = inject(AnalysisService);
  protected readonly source = inject(DataSourceService);

  protected readonly languages = LANGUAGES;
  protected readonly root = signal('');
  protected readonly name = signal('');
  protected readonly selected = signal<readonly string[]>([...LANGUAGES]);
  protected readonly exclude = signal('');

  protected toggle(language: string, enabled: boolean): void {
    this.selected.update((current) => (enabled ? [...current, language] : current.filter((l) => l !== language)));
  }

  protected run(): void {
    if (this.analysis.busy() || !this.root().trim()) return;
    const everything = this.selected().length === LANGUAGES.length;
    void this.analysis.start({
      root: this.root().trim(),
      name: this.name().trim(),
      langs: everything ? [] : [...this.selected()],
      exclude: this.exclude()
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0),
    });
  }
}

import { ChangeDetectionStrategy, Component, inject, model, signal } from '@angular/core';

import { AnalysisService } from '../../services/analysis.service';
import { CheckField } from '../fields/check-field';

const LANGUAGES = ['python', 'typescript', 'rust'] as const;

/** Popup configuring a parse of a folder of the machine; "Run" adds the result to the catalogue. */
@Component({
  selector: 'cv-parse-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField],
  host: { '(document:keydown.escape)': 'close()' },
  styles: `
    .backdrop {
      position: fixed;
      inset: 0;
      z-index: 50;
      background: rgba(0, 0, 0, 0.5);
    }
    .dialog {
      position: fixed;
      top: 50%;
      left: 50%;
      z-index: 51;
      width: min(460px, 92vw);
      max-height: 90vh;
      overflow: auto;
      transform: translate(-50%, -50%);
      padding: 1rem;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: #22252c;
      box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    h3 {
      margin: 0;
    }
    footer {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
      margin-top: 0.75rem;
    }
  `,
  template: `
    @if (open()) {
      <div class="backdrop" (click)="close()"></div>
      <section class="dialog" role="dialog" aria-modal="true" aria-label="Parse a code base">
        <header>
          <h3>Parse a code base</h3>
          <button type="button" title="Close" (click)="close()">×</button>
        </header>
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
        @if (analysis.job(); as job) {
          <p class="muted step">
            {{ job.name }}: {{ job.status === 'running' ? 'running' : job.status === 'done' ? 'done, opened in a tab' : 'failed' }}
          </p>
          <pre class="log" [class.failed]="job.status === 'failed'">{{ job.log }}</pre>
        }
        <footer>
          <button type="button" (click)="close()">Close</button>
          <button type="button" class="primary" [disabled]="analysis.busy() || !root().trim()" (click)="run()">
            {{ analysis.busy() ? 'Running…' : 'Run' }}
          </button>
        </footer>
      </section>
    }
  `,
})
export class ParseDialog {
  protected readonly analysis = inject(AnalysisService);

  readonly open = model(false);

  protected readonly languages = LANGUAGES;
  protected readonly root = signal('');
  protected readonly name = signal('');
  protected readonly selected = signal<readonly string[]>([...LANGUAGES]);
  protected readonly exclude = signal('');

  protected close(): void {
    this.open.set(false);
  }

  protected toggle(language: string, enabled: boolean): void {
    this.selected.update((current) => (enabled ? [...current, language] : current.filter((l) => l !== language)));
  }

  protected async run(): Promise<void> {
    if (this.analysis.busy() || !this.root().trim()) return;
    const everything = this.selected().length === LANGUAGES.length;
    await this.analysis.start({
      root: this.root().trim(),
      name: this.name().trim(),
      langs: everything ? [] : [...this.selected()],
      exclude: this.exclude()
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0),
    });
    if (this.analysis.job()?.status === 'done') this.close();
  }
}

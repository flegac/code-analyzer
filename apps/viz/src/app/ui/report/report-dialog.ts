import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';

import { LEVELS, type Level } from '../../core/report/digest';
import { textStats } from '../../shared/util/text-stats';
import { ReportService } from '../../services/report.service';
import { Dialog } from '../../shared/ui/dialog';
import { MarkdownView } from '../../shared/ui/markdown-view';
import { TextView } from '../../shared/ui/text-view';

const COPIED_MS = 1500;
type Mode = 'preview' | 'markdown';

/** The problems of the project as a document: filter it, make it again, and copy it as markdown into a prompt. */
@Component({
  selector: 'cv-report-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Dialog, MarkdownView, TextView],
  styles: `
    .content {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: min(80vh, 780px);
    }
    .bar {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      font-size: 0.8rem;
    }
    .figures {
      margin-left: auto;
      opacity: 0.65;
      font-variant-numeric: tabular-nums;
    }
    button {
      padding: 0.28rem 0.7rem;
      border: 1px solid var(--border);
      border-radius: 5px;
      color: inherit;
      background: #2c303a;
      font: inherit;
      cursor: pointer;
    }
    button:hover:not(:disabled) {
      background: #363b47;
    }
    button:disabled {
      opacity: 0.5;
      cursor: default;
    }
    button.primary {
      border-color: #4f8cff;
      background: #2a4a85;
    }
    button.done {
      border-color: #2ec4b6;
      background: #1f5a55;
    }
    button.on {
      border-color: #8fb0ff;
      background: #363b47;
    }
    .badge {
      margin-left: 0.25rem;
      padding: 0 0.35rem;
      border-radius: 8px;
      background: #4f8cff;
      font-size: 0.7rem;
    }
    .segments {
      display: inline-flex;
    }
    .segments button {
      border-radius: 0;
    }
    .segments button:first-child {
      border-radius: 5px 0 0 5px;
    }
    .segments button:last-child {
      border-radius: 0 5px 5px 0;
    }
    .filter {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 0.7rem 1.2rem;
      padding: 0.6rem 0.8rem;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: #23262d;
      font-size: 0.8rem;
    }
    .filter h5 {
      margin: 0 0 0.25rem;
      font-size: 0.7rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      opacity: 0.6;
    }
    .filter label {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      padding: 0.08rem 0;
    }
    .rules {
      max-height: 7.5rem;
      overflow: auto;
    }
    input[type='search'],
    select {
      width: 100%;
      padding: 0.25rem 0.4rem;
      color: inherit;
      background: #2c303a;
      border: 1px solid var(--border);
      border-radius: 4px;
      font: inherit;
    }
    .inline {
      display: flex;
      gap: 0.5rem;
    }
    .error {
      color: #ff9f9f;
    }
    .view {
      flex: 1;
      min-height: 0;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: #1b1d23;
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    .empty {
      padding: 1rem;
      opacity: 0.6;
    }
  `,
  template: `
    <cv-dialog title="Problems report" (closed)="closed.emit()">
      <div class="content" style="--dialog-width: 1150px">
        <div class="bar">
          <button type="button" title="Ask the server again (the project may have changed)" [disabled]="report.status() === 'loading'" (click)="report.generate()">
            ↻ Regenerate
          </button>
          <button type="button" [class.on]="filtering()" title="Choose what the report holds" (click)="filtering.set(!filtering())">
            Filter @if (report.filtered()) {
              <span class="badge">on</span>
            }
          </button>
          <span class="segments">
            <button type="button" [class.on]="mode() === 'preview'" (click)="mode.set('preview')">Preview</button>
            <button type="button" [class.on]="mode() === 'markdown'" (click)="mode.set('markdown')">Markdown</button>
          </span>
          @if (report.status() === 'loading') {
            <span>Working…</span>
          }
          @if (report.message()) {
            <span class="error">{{ report.message() }}</span>
          }
          <span class="figures">{{ figures() }}</span>
          <button type="button" title="Save as a .md file" [disabled]="report.markdown() === ''" (click)="download()">Download</button>
          <button type="button" [class.done]="promptCopied()" title="Copy a short prompt listing the problems only" [disabled]="report.prompt() === ''" (click)="copyPrompt()">
            {{ promptCopied() ? 'Copied ✓' : 'LLM' }}
          </button>
          <button type="button" class="primary" [class.done]="copied()" title="Copy the report as markdown, to paste into a prompt" [disabled]="report.markdown() === ''" (click)="copy()">
            {{ copied() ? 'Copied ✓' : 'Copy' }}
          </button>
        </div>

        @if (filtering()) {
          <div class="filter">
            <div>
              <h5>Severity at least</h5>
              <span class="segments">
                @for (level of levels; track level) {
                  <button type="button" [class.on]="report.filter().minLevel === level" (click)="report.setFilter({ minLevel: level })">{{ level }}</button>
                }
              </span>
              <h5 style="margin-top: 0.6rem">Contains</h5>
              <input type="search" placeholder="a name, a file, a word of the message…" [value]="report.filter().text" (input)="report.setFilter({ text: $any($event.target).value })" />
            </div>
            <div>
              <h5>Lenses</h5>
              @for (lens of report.digest()?.lenses ?? []; track lens) {
                <label><input type="checkbox" [checked]="lensOn(lens)" (change)="toggleLens(lens)" /> {{ lens }}</label>
              }
              <h5 style="margin-top: 0.6rem">Rows</h5>
              <div class="inline">
                <label>Ranked <select (change)="report.setFilter({ top: +$any($event.target).value })">
                  @for (value of tops; track value) {
                    <option [value]="value" [selected]="value === report.filter().top">{{ value }}</option>
                  }
                </select></label>
                <label>Per rule <select (change)="report.setFilter({ perRule: +$any($event.target).value })">
                  @for (value of perRules; track value) {
                    <option [value]="value" [selected]="value === report.filter().perRule">{{ value }}</option>
                  }
                </select></label>
              </div>
            </div>
            <div>
              <h5>Rules</h5>
              <div class="rules">
                @for (rule of report.digest()?.rules ?? []; track rule.code) {
                  <label [title]="rule.why"><input type="checkbox" [checked]="codeOn(rule.code)" (change)="toggleCode(rule.code)" /> {{ rule.code }} · {{ rule.title }}</label>
                }
              </div>
            </div>
            <div>
              <h5>From the server</h5>
              <label><input type="checkbox" [checked]="report.request().external" (change)="report.setRequest({ external: $any($event.target).checked }); report.generate()" /> Nodes of libraries too</label>
              <div class="inline" style="margin-top: 0.6rem">
                <button type="button" [disabled]="!report.filtered()" (click)="report.resetFilter()">Reset the filter</button>
              </div>
            </div>
          </div>
        }

        <div class="view">
          @if (report.markdown() === '') {
            <div class="empty">{{ report.status() === 'error' ? '' : 'The report is being made…' }}</div>
          } @else if (mode() === 'preview') {
            <cv-markdown style="flex: 1; min-height: 0" [source]="report.markdown()" />
          } @else {
            <cv-text-view [text]="report.markdown()" [bar]="false" />
          }
        </div>
      </div>
    </cv-dialog>
  `,
})
export class ReportDialog {
  readonly closed = output<void>();

  protected readonly report = inject(ReportService);
  protected readonly levels: readonly Level[] = LEVELS;
  protected readonly tops = [10, 25, 50, 100];
  protected readonly perRules = [3, 8, 15, 30];
  protected readonly mode = signal<Mode>('preview');
  protected readonly filtering = signal(false);
  protected readonly copied = signal(false);
  protected readonly promptCopied = signal(false);

  protected readonly figures = computed(() => {
    const model = this.report.model();
    if (!model) return '';
    const stats = textStats(this.report.markdown());
    return `${model.shown} of ${model.total} findings · about ${stats.tokens} tokens`;
  });

  protected lensOn(lens: string): boolean {
    const { lenses } = this.report.filter();
    return lenses.length === 0 || lenses.includes(lens);
  }

  /** Unticking one of the lenses keeps the others; ticking them all again is the same as no filter. */
  protected toggleLens(lens: string): void {
    const all = this.report.digest()?.lenses ?? [];
    this.report.setFilter({ lenses: toggled(all, this.report.filter().lenses, lens) });
  }

  protected codeOn(code: string): boolean {
    const { codes } = this.report.filter();
    return codes.length === 0 || codes.includes(code);
  }

  protected toggleCode(code: string): void {
    const all = (this.report.digest()?.rules ?? []).map((rule) => rule.code);
    this.report.setFilter({ codes: toggled(all, this.report.filter().codes, code) });
  }

  protected async copy(): Promise<void> {
    await navigator.clipboard.writeText(this.report.markdown());
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), COPIED_MS);
  }

  protected async copyPrompt(): Promise<void> {
    await navigator.clipboard.writeText(this.report.prompt());
    this.promptCopied.set(true);
    setTimeout(() => this.promptCopied.set(false), COPIED_MS);
  }

  protected download(): void {
    const url = URL.createObjectURL(new Blob([this.report.markdown()], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'problems-report.md';
    link.click();
    URL.revokeObjectURL(url);
  }
}

/** The choice after ticking or unticking `item`: an empty list means everything, so the first untick lists all the others. */
function toggled(all: readonly string[], chosen: readonly string[], item: string): string[] {
  const current = chosen.length === 0 ? [...all] : [...chosen];
  const next = current.includes(item) ? current.filter((candidate) => candidate !== item) : [...current, item];
  return next.length === all.length || next.length === 0 ? [] : next;
}

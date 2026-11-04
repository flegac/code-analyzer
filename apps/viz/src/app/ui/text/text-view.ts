import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';

import { textStats } from '../../core/util/text-stats';

const COPIED_MS = 1500;

/** A plain text to read, copy and keep: fixed-width, scrolling, with copy, download and wrapping. */
@Component({
  selector: 'cv-text-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      min-height: 0;
      flex: 1;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: #1b1d23;
      overflow: hidden;
    }
    .bar {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      padding: 0.35rem 0.5rem;
      border-bottom: 1px solid var(--border);
      background: #23262d;
      font-size: 0.78rem;
    }
    .figures {
      margin-right: auto;
      opacity: 0.65;
      font-variant-numeric: tabular-nums;
    }
    button {
      padding: 0.2rem 0.6rem;
      border: 1px solid var(--border);
      border-radius: 4px;
      color: inherit;
      background: #2c303a;
      font: inherit;
      cursor: pointer;
    }
    button:hover {
      background: #363b47;
    }
    button.primary {
      border-color: #4f8cff;
      background: #2a4a85;
    }
    button.done {
      border-color: #2ec4b6;
      background: #1f5a55;
    }
    button[aria-pressed='true'] {
      background: #363b47;
      border-color: #8fb0ff;
    }
    pre {
      flex: 1;
      min-height: 0;
      margin: 0;
      padding: 0.7rem 0.9rem;
      overflow: auto;
      font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      tab-size: 4;
      white-space: pre;
      user-select: text;
    }
    pre.wrap {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .empty {
      padding: 1rem;
      opacity: 0.6;
    }
  `,
  template: `
    @if (bar()) {
    <div class="bar">
      <span class="figures">{{ stats().lines }} lines · {{ stats().characters }} characters · about {{ stats().tokens }} tokens</span>
      <button type="button" [attr.aria-pressed]="wrap()" title="Wrap the long lines" (click)="wrap.set(!wrap())">Wrap</button>
      <button type="button" title="Save as a .txt file" [disabled]="text() === ''" (click)="download()">Download</button>
      <button type="button" class="primary" [class.done]="copied()" title="Copy the whole text" [disabled]="text() === ''" (click)="copy()">
        {{ copied() ? 'Copied ✓' : 'Copy' }}
      </button>
    </div>
    }
    @if (text() === '') {
      <div class="empty">{{ placeholder() }}</div>
    } @else {
      <pre [class.wrap]="wrap()" tabindex="0" (keydown.control.a)="selectAll($event)" (keydown.meta.a)="selectAll($event)">{{ text() }}</pre>
    }
  `,
})
export class TextView {
  readonly text = input.required<string>();
  /** The name of the file when downloaded. */
  readonly filename = input('text.txt');
  readonly placeholder = input('Nothing to show yet.');
  /** The bar with the figures and the buttons; the host can draw its own. */
  readonly bar = input(true);

  protected readonly wrap = signal(false);
  protected readonly copied = signal(false);
  protected readonly stats = computed(() => textStats(this.text()));

  protected async copy(): Promise<void> {
    await navigator.clipboard.writeText(this.text());
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), COPIED_MS);
  }

  protected download(): void {
    const url = URL.createObjectURL(new Blob([this.text()], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = this.filename();
    link.click();
    URL.revokeObjectURL(url);
  }

  /** Select-all inside the text selects the text only, not the page around it. */
  protected selectAll(event: Event): void {
    event.preventDefault();
    const range = document.createRange();
    range.selectNodeContents(event.currentTarget as HTMLElement);
    const selection = getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
}

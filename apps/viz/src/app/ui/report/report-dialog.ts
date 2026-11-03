import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';

import { ReportService } from '../../services/report.service';
import { Dialog } from '../dialog/dialog';
import { TextView } from '../text/text-view';

/** The report of the problems of the project as plain text, with what it holds adjustable and a button to copy it. */
@Component({
  selector: 'cv-report-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Dialog, TextView],
  styles: `
    .content {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      height: min(78vh, 760px);
    }
    .hint {
      margin: 0;
      font-size: 0.8rem;
      opacity: 0.7;
    }
    .options {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.9rem;
      font-size: 0.8rem;
    }
    label {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
    }
    select {
      color: inherit;
      background: #2c303a;
      border: 1px solid var(--border);
      border-radius: 4px;
      font: inherit;
    }
    .error {
      color: #ff9f9f;
    }
    .busy {
      opacity: 0.7;
    }
  `,
  template: `
    <cv-dialog title="Problems report" (closed)="closed.emit()">
      <div class="content" style="--dialog-width: 1100px">
        <p class="hint">
          The main design problems of the project, found by the rules of every notion, as plain text: paste it into a prompt to ask an agent to fix them.
        </p>
        <div class="options">
          <label>Ranked <select (change)="change({ top: +$any($event.target).value })">
            @for (value of tops; track value) {
              <option [value]="value" [selected]="value === report.options().top">{{ value }}</option>
            }
          </select></label>
          <label>Per rule <select (change)="change({ perRule: +$any($event.target).value })">
            @for (value of perRules; track value) {
              <option [value]="value" [selected]="value === report.options().perRule">{{ value }}</option>
            }
          </select></label>
          <label><input type="checkbox" [checked]="report.options().external" (change)="change({ external: $any($event.target).checked })" /> Libraries too</label>
          @if (report.status() === 'loading') {
            <span class="busy">Working…</span>
          }
          @if (report.message()) {
            <span class="error">{{ report.message() }}</span>
          }
        </div>
        <cv-text-view [text]="report.text()" [filename]="'problems-report.txt'" placeholder="The report is being made…" />
      </div>
    </cv-dialog>
  `,
})
export class ReportDialog {
  readonly closed = output<void>();

  protected readonly report = inject(ReportService);
  protected readonly tops = [10, 25, 50, 100];
  protected readonly perRules = [3, 8, 15, 30];

  protected change(changes: Parameters<ReportService['setOptions']>[0]): void {
    this.report.setOptions(changes);
    void this.report.generate();
  }
}

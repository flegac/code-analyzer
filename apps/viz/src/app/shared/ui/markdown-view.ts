import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { marked } from 'marked';

/** A markdown text drawn as a document: headings, lists and tables, in the colours of the viewer. The html is cleaned by Angular. */
@Component({
  selector: 'cv-markdown',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: block;
      overflow: auto;
      padding: 0.2rem 1rem 1rem;
      font-size: 13px;
      line-height: 1.5;
      user-select: text;
    }
    :host ::ng-deep h1 {
      margin: 0.8rem 0 0.4rem;
      font-size: 1.35rem;
    }
    :host ::ng-deep h2 {
      margin: 1.4rem 0 0.4rem;
      padding-bottom: 0.25rem;
      border-bottom: 1px solid var(--border);
      font-size: 1.05rem;
    }
    :host ::ng-deep p,
    :host ::ng-deep ul {
      margin: 0.35rem 0;
    }
    :host ::ng-deep ul {
      padding-left: 1.2rem;
    }
    :host ::ng-deep em {
      opacity: 0.7;
    }
    :host ::ng-deep code {
      padding: 0.05rem 0.3rem;
      border-radius: 3px;
      background: #2b303b;
      font: 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      overflow-wrap: anywhere;
    }
    :host ::ng-deep table {
      width: 100%;
      margin: 0.5rem 0;
      border-collapse: collapse;
      font-size: 12px;
    }
    :host ::ng-deep th,
    :host ::ng-deep td {
      padding: 0.25rem 0.55rem;
      border-bottom: 1px solid #2c303a;
      text-align: left;
      vertical-align: top;
    }
    :host ::ng-deep th {
      position: sticky;
      top: 0;
      background: #23262d;
      font-weight: 600;
      white-space: nowrap;
    }
    :host ::ng-deep tr:hover td {
      background: #262a33;
    }
  `,
  template: `<div [innerHTML]="html()"></div>`,
})
export class MarkdownView {
  readonly source = input.required<string>();

  protected readonly html = computed(() => marked.parse(this.source(), { async: false, gfm: true }));
}

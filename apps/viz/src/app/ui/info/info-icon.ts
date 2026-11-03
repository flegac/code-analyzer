import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, viewChild } from '@angular/core';

import { HELP, type HelpId } from '../../core/help/help-topics';

const MARGIN = 8;

/** A small ⓘ: click it to read what something is. Give a `topic`, or a `heading` and a `text` of its own. */
@Component({
  selector: 'cv-info',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: inline-flex;
      flex: none;
    }
    button {
      width: 1.05rem;
      height: 1.05rem;
      padding: 0;
      border-radius: 50%;
      font: italic 700 0.7rem/1 Georgia, serif;
      opacity: 0.75;
    }
    button:hover {
      opacity: 1;
    }
    [popover] {
      position: fixed;
      inset: auto;
      width: 19rem;
      max-width: calc(100vw - 1rem);
      margin: 0;
      padding: 0.7rem 0.8rem;
      border: 1px solid var(--border);
      border-radius: 8px;
      color: var(--text);
      background: #22252c;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.5);
      font-size: 0.78rem;
      line-height: 1.4;
      text-align: left;
      font-style: normal;
      font-weight: 400;
    }
    h5 {
      margin: 0 0 0.3rem;
      font-size: 0.85rem;
    }
    p {
      margin: 0.3rem 0 0;
    }
  `,
  template: `
    <button type="button" class="info" [attr.aria-label]="'About ' + content().title" title="What is this?" (click)="toggle($event)">i</button>
    <div popover="auto" #pop>
      <h5>{{ content().title }}</h5>
      @for (paragraph of content().paragraphs; track $index) {
        <p>{{ paragraph }}</p>
      }
    </div>
  `,
})
export class InfoIcon {
  readonly topic = input<HelpId | null>(null);
  readonly heading = input('');
  readonly text = input('');

  protected readonly content = computed(() => {
    const id = this.topic();
    if (id) return HELP[id];
    return { title: this.heading(), paragraphs: this.text() ? [this.text()] : [] };
  });

  private readonly pop = viewChild.required<ElementRef<HTMLElement>>('pop');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected toggle(event: Event): void {
    event.stopPropagation();
    event.preventDefault();
    const popup = this.pop().nativeElement;
    if (popup.matches(':popover-open')) return popup.hidePopover();
    popup.showPopover();
    const anchor = this.host.nativeElement.getBoundingClientRect();
    const { width, height } = popup.getBoundingClientRect();
    const left = Math.min(Math.max(MARGIN, anchor.left), window.innerWidth - width - MARGIN);
    const below = anchor.bottom + 4;
    const top = below + height + MARGIN > window.innerHeight ? Math.max(MARGIN, anchor.top - height - 4) : below;
    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
  }
}

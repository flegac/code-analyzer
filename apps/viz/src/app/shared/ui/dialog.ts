import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, input, output, viewChild } from '@angular/core';

/** A modal popup centred on the screen. It opens as soon as it is created: show it with `@if`. */
@Component({
  selector: 'cv-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    dialog {
      width: min(var(--dialog-width, 960px), 94vw);
      max-height: 92vh;
      padding: 0;
      border: 1px solid var(--border);
      border-radius: 8px;
      color: var(--text);
      background: #22252c;
      box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
    }
    dialog::backdrop {
      background: rgba(0, 0, 0, 0.55);
    }
    .body {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      padding: 1rem;
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
    }
    h3 {
      margin: 0;
    }
  `,
  template: `
    <dialog #dialog [attr.aria-label]="title()" (close)="closed.emit()" (click)="closeOnBackdrop($event)">
      <div class="body">
        <header>
          <h3>{{ title() }}</h3>
          <button type="button" title="Close" (click)="dialog.close()">×</button>
        </header>
        <ng-content />
      </div>
    </dialog>
  `,
})
export class Dialog {
  readonly title = input.required<string>();
  readonly closed = output<void>();

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  protected closeOnBackdrop(event: MouseEvent): void {
    const dialog = this.dialog().nativeElement;
    if (event.target === dialog) dialog.close();
  }
}

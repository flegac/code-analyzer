import { ChangeDetectionStrategy, Component, ElementRef, computed, inject } from '@angular/core';

import { ActionService } from '../../services/actions.service';
import { ContextMenuService } from '../../services/context-menu.service';

/** The actions of what was right-clicked, wherever it was: the same ones as in the card over the view. */
@Component({
  selector: 'cv-context-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:pointerdown)': 'closeOutside($event)',
    '(document:keydown.escape)': 'menu.close()',
    '(window:blur)': 'menu.close()',
    '(window:resize)': 'menu.close()',
    '(document:contextmenu)': 'closeOutside($event)',
  },
  styles: `
    .menu {
      position: fixed;
      z-index: 1000;
      min-width: 170px;
      padding: 4px 0;
      font-size: 0.78rem;
      background: var(--panel-bg, #1b1f27);
      border: 1px solid var(--border);
      border-radius: 6px;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
    }
    .head {
      padding: 2px 10px 4px;
      opacity: 0.6;
      font-size: 0.7rem;
      text-transform: uppercase;
    }
    button {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      padding: 3px 10px;
      border: 0;
      background: transparent;
      text-align: left;
    }
    button:hover {
      background: rgba(79, 140, 255, 0.28);
    }
    .mark {
      flex: none;
      width: 1em;
      text-align: center;
    }
  `,
  template: `
    @if (view(); as view) {
      <div class="menu" role="menu" [style.left.px]="view.x" [style.top.px]="view.y">
        <div class="head">{{ view.kind }}</div>
        @for (action of view.actions; track action.id) {
          <button type="button" role="menuitem" [title]="action.hint" (click)="run(action.id, action.checked)">
            <span class="mark">{{ action.checked === null ? action.glyph : action.checked ? '✓' : '' }}</span>
            {{ action.label }}
          </button>
        }
      </div>
    }
  `,
})
export class ContextMenu {
  protected readonly menu = inject(ContextMenuService);
  private readonly actions = inject(ActionService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly view = computed(() => {
    const state = this.menu.state();
    if (!state) return null;
    const actions = this.actions.actionsFor(state.target);
    const x = Math.min(state.x, window.innerWidth - 190);
    const y = Math.min(state.y, window.innerHeight - (actions.length * 24 + 40));
    return { kind: state.target.kind, x: Math.max(x, 0), y: Math.max(y, 0), actions };
  });

  protected run(id: string, checked: boolean | null): void {
    const state = this.menu.state();
    if (!state) return;
    this.actions.run(id, state.target, checked === null ? undefined : !checked);
    this.menu.close();
  }

  protected closeOutside(event: Event): void {
    if (event.type === 'contextmenu' || !this.host.nativeElement.contains(event.target as Node)) this.menu.close();
  }
}

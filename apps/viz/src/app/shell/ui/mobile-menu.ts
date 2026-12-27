import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';

import type { Menu, MenuItem } from './menu-types';

/** The menus of the top bar on a small screen: a burger button that opens them as sections of a list, one open at a time. */
@Component({
  selector: 'cv-mobile-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: block;
    }
    .bar {
      display: flex;
      align-items: center;
      gap: 8px;
      height: 44px;
      padding: 0 8px;
    }
    .burger {
      width: 44px;
      height: 36px;
      font-size: 1.2rem;
    }
    .title {
      flex: 1;
      overflow: hidden;
      font-weight: 600;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .backdrop {
      position: fixed;
      inset: 44px 0 0;
      z-index: 39;
    }
    .drawer {
      position: fixed;
      top: 48px;
      left: 8px;
      z-index: 40;
      width: min(300px, calc(100vw - 16px));
      max-height: min(70dvh, calc(100dvh - 64px));
      overflow: auto;
      background: #22252c;
      border: 1px solid var(--border);
      border-radius: 8px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
    }
    .heading {
      padding: 10px 16px 4px;
      color: var(--muted);
      font-size: 0.75rem;
      text-transform: uppercase;
    }
    .section {
      display: flex;
      align-items: center;
      justify-content: space-between;
      width: 100%;
      min-height: 44px;
      padding: 0 16px;
      font-weight: 600;
      text-align: left;
      background: #1d2026;
      border: 0;
      border-bottom: 1px solid var(--border);
      border-radius: 0;
    }
    .item {
      display: flex;
      align-items: center;
      gap: 10px;
      width: 100%;
      min-height: 44px;
      padding: 0 16px 0 12px;
      text-align: left;
      background: transparent;
      border: 0;
      border-bottom: 1px solid rgba(255, 255, 255, 0.05);
      border-radius: 0;
    }
    .item:disabled {
      color: var(--muted);
    }
    .check {
      width: 1.2em;
      color: var(--accent);
    }
    .label {
      flex: 1;
    }
    .hint {
      color: var(--muted);
      font-size: 0.8rem;
    }
    hr {
      margin: 0;
      border: 0;
      border-top: 1px solid var(--border);
    }
  `,
  template: `
    <div class="bar">
      <button type="button" class="burger" aria-label="Menu" [attr.aria-expanded]="opened()" (click)="toggle()">{{ opened() ? '✕' : '☰' }}</button>
      <span class="title">{{ title() }}</span>
    </div>
    @if (opened()) {
      <div class="backdrop" (click)="opened.set(false)"></div>
      <nav class="drawer" role="menu">
        <div class="heading">Panels</div>
        @for (panel of panels(); track panel.label) {
          <button type="button" role="menuitem" class="item" (click)="pick(panel)">
            <span class="check">{{ panel.checked ? '✓' : '' }}</span>
            <span class="label">{{ panel.label }}</span>
          </button>
        }
        <div class="heading">Menus</div>
        @for (menu of menus(); track menu.label; let index = $index) {
          <button type="button" class="section" [attr.aria-expanded]="section() === index" (click)="section.set(section() === index ? null : index)">
            {{ menu.label }} <span>{{ section() === index ? '▾' : '▸' }}</span>
          </button>
          @if (section() === index) {
            @for (item of menu.items; track $index) {
              @if (item.separator) {
                <hr />
              } @else {
                <button type="button" role="menuitem" class="item" [disabled]="item.disabled" (click)="pick(item)">
                  <span class="check">{{ item.checked ? '✓' : '' }}</span>
                  <span class="label">{{ item.label }}</span>
                  <span class="hint">{{ item.hint }}</span>
                </button>
              }
            }
          }
        }
      </nav>
    }
  `,
})
export class MobileMenu {
  readonly menus = input.required<readonly Menu[]>();
  /** The main panels, listed first so that one tap opens them. */
  readonly panels = input<readonly MenuItem[]>([]);
  readonly title = input('');
  readonly picked = output<MenuItem>();

  protected readonly opened = signal(false);
  protected readonly section = signal<number | null>(null);

  protected toggle(): void {
    this.opened.update((open) => !open);
  }

  protected pick(item: MenuItem): void {
    this.picked.emit(item);
    if (!item.keepOpen) this.opened.set(false);
  }
}

import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';

import { AuthService, type Right } from '../../workspace/services/auth.service';
import { Icon } from '../../shared/ui/icon';

const ROLES = { local: 'Local use, no sign-in', guest: 'Guest', user: 'User', admin: 'Administrator' } as const;

const RIGHTS: readonly (readonly [Right, string])[] = [
  ['serverFiles', 'Import folders of the server'],
  ['databases', 'Read the data model of a database'],
  ['settings', 'Change views, filters and plugins'],
  ['delete', 'Delete projects'],
];

/** The icon of the person at the top right: who the server takes them for, and the way out. */
@Component({
  selector: 'cv-user-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  template: `
    @if (user(); as user) {
      <button type="button" class="who" [class.open]="open()" [title]="'Profile of ' + user.name" aria-haspopup="true" [attr.aria-expanded]="open()" (click)="toggle()">
        <cv-icon name="user" />
      </button>
      @if (open()) {
        <div class="panel card">
          <strong>{{ user.name }}</strong>
          <span class="muted">{{ roles[user.role] }}</span>
          <button type="button" class="action profile" [attr.aria-expanded]="details()" (click)="details.set(!details())">Profile</button>
          @if (details()) {
            <dl>
              <dt>Name</dt>
              <dd>{{ user.name }}</dd>
              <dt>Role</dt>
              <dd>{{ roles[user.role] }}</dd>
              <dt>Projects</dt>
              <dd>{{ limit() }}</dd>
            </dl>
            <ul>
              @for (right of rights(); track right.label) {
                <li [class.no]="!right.allowed">{{ right.allowed ? '✓' : '✗' }} {{ right.label }}</li>
              }
            </ul>
          }
          @if (auth.account()) {
            <button type="button" class="action leave" (click)="auth.signOut()">{{ user.role === 'guest' ? 'Leave the guest mode' : 'Sign out' }}</button>
          }
        </div>
      }
    }
  `,
  styles: [
    `
      :host { position: absolute; top: 0; right: 0.5rem; z-index: 40; }
      .who { display: flex; align-items: center; height: 28px; padding: 0 0.4rem; border: 0; background: none; color: inherit; cursor: pointer; }
      .who:hover, .who.open { color: #4f8cff; }
      .card { position: absolute; top: 30px; right: 0; display: flex; flex-direction: column; gap: 0.35rem; min-width: 16rem; padding: 0.7rem 0.85rem; font-size: 0.8rem; }
      .muted { color: #8a94a6; }
      .action { text-align: left; font: inherit; color: inherit; background: none; border: 1px solid var(--border); border-radius: 5px; padding: 0.3rem 0.55rem; cursor: pointer; }
      dl { display: grid; grid-template-columns: auto 1fr; gap: 0.2rem 0.75rem; margin: 0; }
      dt { color: #8a94a6; }
      dd { margin: 0; }
      ul { margin: 0; padding: 0; list-style: none; }
      li.no { color: #8a94a6; }
    `,
  ],
})
export class UserMenu {
  protected readonly auth = inject(AuthService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly roles = ROLES;
  protected readonly open = signal(false);
  protected readonly details = signal(false);
  protected readonly user = computed(() => this.auth.session()?.user ?? null);
  protected readonly rights = computed(() => RIGHTS.map(([key, label]) => ({ label, allowed: this.auth.can(key) })));
  protected readonly limit = computed(() => {
    const most = this.auth.session()?.rights?.maxProjects;
    return most ? `${most} at most` : 'No limit';
  });

  protected toggle(): void {
    this.open.update((open) => !open);
    this.details.set(false);
  }

  @HostListener('document:click', ['$event'])
  protected closeOnOutsideClick(event: MouseEvent): void {
    if (!this.host.nativeElement.contains(event.target as Node)) this.open.set(false);
  }

  @HostListener('document:keydown.escape')
  protected closeOnEscape(): void {
    this.open.set(false);
  }
}

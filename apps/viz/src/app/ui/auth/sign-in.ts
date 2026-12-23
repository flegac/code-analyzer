import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { AuthService } from '../../services/auth.service';

/**
 * The way in, over everything else, when the server asks for one: the creation of the first administrator, a name and
 * a password, or a button to the identity provider.
 */
@Component({
  selector: 'cv-sign-in',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      position: fixed;
      inset: 0;
      z-index: 1000;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #16181d;
    }
    .card,
    form {
      display: flex;
      flex-direction: column;
      gap: 0.8rem;
    }
    .card {
      width: min(360px, 90vw);
      padding: 1.5rem;
      border: 1px solid var(--border);
      border-radius: 8px;
      color: var(--text);
      background: #22252c;
    }
    h1,
    p {
      margin: 0;
    }
    h1 {
      font-size: 1.3rem;
    }
    label {
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
    }
    .error {
      color: #ff8a8a;
    }
  `,
  template: `
    <div class="card" role="dialog" aria-label="Sign in">
      <h1>Code Analyzer</h1>
      @if (auth.failed()) {
        <p class="error">The sign-in did not succeed. Try again.</p>
      }
      @if (auth.session()?.password) {
        <form (submit)="submit($event)">
          @if (setup()) {
            <p>First visit: choose the password of the administrator account.</p>
          }
          <label>
            Account name
            <input type="text" name="name" autocomplete="username" [value]="name()" (input)="name.set($any($event.target).value)" />
          </label>
          <label>
            Password
            <input type="password" name="password" [attr.autocomplete]="setup() ? 'new-password' : 'current-password'" [value]="password()" (input)="password.set($any($event.target).value)" />
          </label>
          @if (setup()) {
            <label>
              Password, again
              <input type="password" name="again" autocomplete="new-password" [value]="again()" (input)="again.set($any($event.target).value)" />
            </label>
            @if (auth.session()?.setupCode) {
              <label>
                Setup code, written in the server log
                <input type="text" name="code" autocomplete="off" [value]="code()" (input)="code.set($any($event.target).value)" />
              </label>
            }
          }
          @if (error(); as error) {
            <p class="error" role="alert">{{ error }}</p>
          }
          <button type="submit" class="primary" [disabled]="busy() || !ready()">{{ setup() ? 'Create the account' : 'Sign in' }}</button>
        </form>
      } @else {
        <button type="button" class="primary" (click)="auth.signIn()">Sign in</button>
      }
      @if (auth.session()?.guests) {
        <button type="button" (click)="auth.tryAsGuest()">Try as a guest</button>
        <p class="muted">Guests share one space: what you import as a guest is visible to everyone.</p>
      }
    </div>
  `,
})
export class SignIn {
  protected readonly auth = inject(AuthService);
  protected readonly setup = computed(() => this.auth.session()?.setup === true);
  protected readonly name = signal(this.auth.session()?.setup ? 'admin' : '');
  protected readonly password = signal('');
  protected readonly again = signal('');
  protected readonly code = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly ready = computed(() => {
    if (!this.name().trim() || !this.password()) return false;
    return !this.setup() || this.password() === this.again();
  });

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.ready() || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      if (this.setup()) await this.auth.setUp(this.name().trim(), this.password(), this.code());
      else await this.auth.signInWithPassword(this.name().trim(), this.password());
    } catch (error) {
      this.error.set(detailOf(error));
      this.busy.set(false);
    }
  }
}

/** The server answers `{"detail": …}`, read here as text. */
function detailOf(error: unknown): string {
  const body = (error as { error?: unknown } | null)?.error;
  try {
    return (JSON.parse(body as string) as { detail: string }).detail;
  } catch {
    return 'The server is unreachable.';
  }
}

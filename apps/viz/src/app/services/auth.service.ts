import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { RECENT_PROJECTS_KEY } from './recent-projects.service';
import { ServerService } from './server.service';

/** What the server lets the caller do inside their space. */
export interface Rights {
  serverFiles: boolean;
  databases: boolean;
  settings: boolean;
  delete: boolean;
  /** The most projects the space may hold; no limit when none. */
  maxProjects?: number | null;
}

/** The rights that are a yes or a no. */
export type Right = Exclude<keyof Rights, 'maxProjects'>;

export interface Session {
  /** Whether the server asks people to sign in. */
  guarded: boolean;
  /** Whether it can be tried without an account. */
  guests: boolean;
  /** Whether people give a name and a password to the server, rather than go to an identity provider. */
  password?: boolean;
  /** No administrator yet: the first one is to be created, with the code of the server log when `setupCode`. */
  setup?: boolean;
  setupCode?: boolean;
  user: { name: string; role: 'local' | 'guest' | 'user' | 'admin' } | null;
  rights: Rights | null;
}

/** Who the server takes the viewer for. The server decides; this only shows what it would accept. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly server = inject(ServerService);

  readonly session = signal<Session | null>(null);
  private readonly asked = signal(false);
  /** A sign-in that the server turned down brings the person back with a mark in the address. */
  readonly failed = signal(new URLSearchParams(location.search).get('signin') === 'failed');

  readonly signedOut = computed(() => {
    const session = this.session();
    return !!session?.guarded && !session.user;
  });
  /** Whether the server has had its say and lets the viewer work: nothing may open over the sign-in before. */
  readonly admitted = computed(() => this.asked() && !this.signedOut());
  readonly guest = computed(() => this.session()?.user?.role === 'guest');
  readonly account = computed(() => (this.session()?.guarded ? (this.session()?.user ?? null) : null));

  /** Everything is offered until the server says otherwise. */
  can(right: Right): boolean {
    return this.session()?.rights?.[right] ?? true;
  }

  async refresh(): Promise<void> {
    try {
      this.session.set(await firstValueFrom(this.http.get<Session>('api/auth/me')));
    } catch {
      this.session.set(null);
    }
    this.asked.set(true);
  }

  signIn(): void {
    location.assign(this.server.resolve('api/auth/login'));
  }

  /** Creates the first administrator; rejects with what the server says is wrong. */
  async setUp(name: string, password: string, code: string): Promise<void> {
    await this.post('api/auth/setup', { name, password, code });
  }

  async signInWithPassword(name: string, password: string): Promise<void> {
    await this.post('api/auth/password', { name, password });
  }

  private async post(path: string, body: object): Promise<void> {
    await firstValueFrom(this.http.post(path, body, { responseType: 'text' }));
    this.restart();
  }

  async tryAsGuest(): Promise<void> {
    await firstValueFrom(this.http.post('api/auth/guest', null, { responseType: 'text' }));
    this.restart();
  }

  async signOut(): Promise<void> {
    await firstValueFrom(this.http.post('api/auth/logout', null, { responseType: 'text' }));
    // the next person at this browser learns nothing of the projects opened here
    try {
      localStorage.removeItem(RECENT_PROJECTS_KEY);
    } catch {
      // storage refused: nothing was kept
    }
    this.restart();
  }

  /** Starts over, so that nothing read for one identity stays on screen for another. */
  private restart(): void {
    location.assign(location.pathname);
  }
}

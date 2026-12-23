import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { AuthService, type Session } from './auth.service';
import { serverInterceptor } from './server.interceptor';

const GUEST: Session = {
  guarded: true,
  guests: true,
  user: { name: 'guest', role: 'guest' },
  rights: { serverFiles: false, databases: false, settings: false, delete: false },
};

describe('AuthService', () => {
  let auth: AuthService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withInterceptors([serverInterceptor])), provideHttpClientTesting()] });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  async function answer(session: Session): Promise<void> {
    const done = auth.refresh();
    const request = http.expectOne('api/auth/me');
    expect(request.request.withCredentials).toBe(true);
    request.flush(session);
    await done;
  }

  it('offers everything until the server says otherwise', () => {
    expect(auth.can('databases')).toBe(true);
    expect(auth.signedOut()).toBe(false);
  });

  it('lets nothing open before the server has answered, nor when nobody is signed in', async () => {
    expect(auth.admitted()).toBe(false);
    await answer({ guarded: true, guests: true, user: null, rights: null });
    expect(auth.admitted()).toBe(false);
    await answer(GUEST);
    expect(auth.admitted()).toBe(true);
  });

  it('keeps a guest to what a guest may do', async () => {
    await answer(GUEST);
    expect(auth.guest()).toBe(true);
    expect(auth.can('settings')).toBe(false);
  });

  it('asks to sign in when the server does and nobody is', async () => {
    await answer({ guarded: true, guests: false, user: null, rights: null });
    expect(auth.signedOut()).toBe(true);
    expect(auth.account()).toBeNull();
  });

  it('asks nothing of a server without authentication', async () => {
    await answer({ guarded: false, guests: false, user: { name: 'local', role: 'local' }, rights: { serverFiles: true, databases: true, settings: true, delete: true } });
    expect(auth.signedOut()).toBe(false);
    expect(auth.account()).toBeNull();
  });
});

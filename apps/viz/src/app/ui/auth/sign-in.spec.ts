import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { AuthService, type Session } from '../../services/auth.service';
import { SignIn } from './sign-in';

const session = (change: Partial<Session>): Session => ({ guarded: true, guests: false, user: null, rights: null, ...change });

describe('SignIn', () => {
  async function show(state: Session): Promise<HTMLElement> {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    TestBed.inject(AuthService).session.set(state);
    const fixture = TestBed.createComponent(SignIn);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  const fields = (page: HTMLElement) => [...page.querySelectorAll('input')].map((input) => input.name);

  it('creates the administrator on the first visit, and asks for the code only when the server does', async () => {
    const page = await show(session({ password: true, setup: true }));
    expect(fields(page)).toEqual(['name', 'password', 'again']);
    expect(page.querySelector('input')?.value).toBe('admin');
  });

  it('asks for the setup code of an exposed server', async () => {
    const page = await show(session({ password: true, setup: true, setupCode: true }));
    expect(fields(page)).toContain('code');
  });

  it('then asks for a name and a password', async () => {
    const page = await show(session({ password: true }));
    expect(fields(page)).toEqual(['name', 'password']);
    TestBed.inject(HttpTestingController).verify();
  });

  it('leaves the password to the identity provider when there is one', async () => {
    const page = await show(session({ password: false }));
    expect(fields(page)).toEqual([]);
  });
});

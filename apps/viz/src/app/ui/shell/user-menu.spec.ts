import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { AuthService, type Session } from '../../workspace/services/auth.service';
import { UserMenu } from './user-menu';

const rights = { serverFiles: false, databases: false, settings: true, delete: true, maxProjects: 100 };

describe('UserMenu', () => {
  async function show(state: Session) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    TestBed.inject(AuthService).session.set(state);
    const fixture = TestBed.createComponent(UserMenu);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const click = async (selector: string) => {
      page.querySelector<HTMLButtonElement>(selector)!.click();
      await fixture.whenStable();
    };
    return { page, click };
  }

  it('shows the profile of an account and offers to sign out', async () => {
    const { page, click } = await show({ guarded: true, guests: false, user: { name: 'ada', role: 'user' }, rights });

    await click('.who');
    await click('.profile');

    expect(page.textContent).toContain('ada');
    expect(page.textContent).toContain('100 at most');
    expect(page.textContent).toContain('✗ Read the data model of a database');
    expect(page.querySelector('.leave')?.textContent).toContain('Sign out');
  });

  it('has nothing to sign out of in local use', async () => {
    const { page, click } = await show({ guarded: false, guests: false, user: { name: 'local', role: 'local' }, rights: null });

    await click('.who');

    expect(page.textContent).toContain('no sign-in');
    expect(page.querySelector('.leave')).toBeNull();
  });
});

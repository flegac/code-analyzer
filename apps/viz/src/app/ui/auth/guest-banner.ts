import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { AuthService } from '../../services/auth.service';

/** A reminder, always on screen for a guest, that the space is everyone's. */
@Component({
  selector: 'cv-guest-banner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 0.8rem;
      padding: 4px 8px;
      color: #1b1b1b;
      background: #f0c04a;
      font-size: 12px;
    }
  `,
  template: `
    <span role="status">Guest space: the projects imported here are visible to everyone.</span>
    <button type="button" (click)="auth.signOut()">Leave</button>
  `,
})
export class GuestBanner {
  protected readonly auth = inject(AuthService);
}

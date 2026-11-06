import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';

import { DEFAULT_SERVER_URL, ServerService } from '../../services/server.service';
import { Dialog } from '../dialog/dialog';

/** Where the code-parser server is: the address is changed and joined while the viewer runs. */
@Component({
  selector: 'cv-server-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Dialog],
  styles: `
    form {
      display: flex;
      gap: 0.5rem;
    }
    input {
      flex: 1;
    }
    .state::before {
      content: '';
      display: inline-block;
      width: 0.6rem;
      height: 0.6rem;
      margin-right: 0.4rem;
      border-radius: 50%;
      background: var(--muted);
    }
    .connected::before {
      background: #5fd38d;
    }
    .unreachable::before {
      background: #ff8a8a;
    }
  `,
  template: `
    <cv-dialog title="Server connection" (closed)="closed.emit()">
      <div style="--dialog-width: 480px">
        <p class="muted">
          The viewer works without the code-parser server (folders of this computer can be opened); the server brings the catalogue,
          the analyses and the live updates. Start it with <code>just api</code>.
        </p>
        <form (submit)="connect($event)">
          <input type="text" aria-label="Server address" [placeholder]="defaultUrl" [value]="address()" (input)="address.set($any($event.target).value)" />
          <button type="submit" [disabled]="server.status() === 'connecting'">Connect</button>
        </form>
        <p class="state" [class]="server.status()" role="status">{{ state() }}</p>
      </div>
    </cv-dialog>
  `,
})
export class ServerDialog {
  protected readonly server = inject(ServerService);
  readonly closed = output<void>();

  protected readonly defaultUrl = DEFAULT_SERVER_URL;
  protected readonly address = signal(this.server.url());
  protected readonly state = computed(() => {
    switch (this.server.status()) {
      case 'connected':
        return `Connected to ${this.server.url()}`;
      case 'connecting':
        return 'Connecting…';
      case 'unreachable':
        return 'No answer: is the server started at this address?';
      default:
        return 'Not connected';
    }
  });

  protected async connect(event: Event): Promise<void> {
    event.preventDefault();
    await this.server.connect(this.address());
  }
}

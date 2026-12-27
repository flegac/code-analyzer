import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';

import { AuthService } from '../../services/auth.service';
import { ApiService, type LanguagePlugin } from '../../services/api.service';
import { ServerService } from '../../services/server.service';
import { Dialog } from '../../shared/ui/dialog';

/** The languages the parser supports, and the plugins that add one: installed from an archive or an address, removed, saved. */
@Component({
  selector: 'cv-languages-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Dialog],
  styles: `
    ul {
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
      max-height: 45vh;
      margin: 0;
      padding: 0;
      overflow-y: auto;
      list-style: none;
    }
    li {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.35rem 0.5rem;
      border: 1px solid var(--border);
      border-radius: 6px;
    }
    .info {
      flex: 1;
      min-width: 0;
    }
    .tag {
      padding: 0 0.35rem;
      font-size: 0.7rem;
      border: 1px solid var(--border);
      border-radius: 8px;
    }
    form {
      display: flex;
      gap: 0.5rem;
    }
    input[type='text'] {
      flex: 1;
    }
    .error {
      color: #ff8a8a;
    }
  `,
  template: `
    <cv-dialog title="Supported languages" (closed)="closed.emit()">
      <div style="--dialog-width: 640px">
        <input #archive type="file" accept=".zip,application/zip" hidden (change)="installFile($any($event.target).files?.[0]); $any($event.target).value = ''" />
        @if (unreachable()) {
          <p class="muted">The parser is not reachable: connect to the server first (Settings › Server connection).</p>
        } @else {
          <ul>
            @for (plugin of plugins(); track plugin.id) {
              <li>
                <div class="info">
                  <strong>{{ plugin.name }}</strong>
                  <span class="muted"> {{ plugin.version }} · {{ plugin.extensions.join(' ') }}</span>
                  @if (plugin.description) {
                    <div class="muted">{{ plugin.description }}</div>
                  }
                </div>
                <span class="tag">{{ plugin.builtin ? 'built in' : 'added' }}</span>
                <a [href]="archiveUrl(plugin)" [download]="plugin.id + '.zip'" title="Download the archive of this plugin"><button type="button">Download</button></a>
                <button type="button" [disabled]="busy()" [title]="plugin.builtin ? 'Nothing to remove: it ships with the parser' : 'Remove this plugin'" [hidden]="plugin.builtin || !auth.can('settings')" (click)="remove(plugin)">Remove</button>
              </li>
            }
          </ul>
        }
        @if (auth.can('settings')) {
          <div>
            <button type="button" class="primary" [disabled]="busy() || unreachable()" (click)="archive.click()">Install a plugin (zip)…</button>
          </div>
          <form (submit)="installUrl($event)">
            <input type="text" aria-label="Address of a plugin archive" placeholder="https://example.org/lang-kotlin.zip" [value]="url()" (input)="url.set($any($event.target).value)" />
            <button type="submit" [disabled]="busy() || unreachable() || url().trim() === ''">Download and install</button>
          </form>
        }
        @if (message(); as text) {
          <p [class.error]="failed()" role="status">{{ text }}</p>
        }
      </div>
    </cv-dialog>
  `,
})
export class LanguagesDialog {
  private readonly api = inject(ApiService);
  private readonly server = inject(ServerService);
  readonly closed = output<void>();

  protected readonly plugins = signal<readonly LanguagePlugin[]>([]);
  protected readonly unreachable = signal(false);
  protected readonly busy = signal(false);
  protected readonly message = signal<string | null>(null);
  protected readonly failed = signal(false);
  protected readonly auth = inject(AuthService);
  protected readonly url = signal('');

  constructor() {
    void this.load();
  }

  protected archiveUrl(plugin: LanguagePlugin): string {
    return this.server.resolve(this.api.pluginArchivePath(plugin.id));
  }

  protected installFile(file: File | undefined): Promise<void> {
    return file ? this.install(() => Promise.resolve(file), file.name) : Promise.resolve();
  }

  protected installUrl(event: Event): Promise<void> {
    event.preventDefault();
    const address = this.url().trim();
    return this.install(async () => {
      const response = await fetch(address);
      if (!response.ok) throw new Error(`the address answered ${response.status}`);
      return response.blob();
    }, address);
  }

  protected async remove(plugin: LanguagePlugin): Promise<void> {
    await this.run(async () => {
      await this.api.removePlugin(plugin.id);
      return `${plugin.name} removed.`;
    });
  }

  private install(archive: () => Promise<Blob>, source: string): Promise<void> {
    return this.run(async () => {
      const plugin = await this.api.installPlugin(await archive());
      this.url.set('');
      return `${plugin.name} ${plugin.version} installed (from ${source}).`;
    });
  }

  private async run(action: () => Promise<string>): Promise<void> {
    this.busy.set(true);
    this.message.set(null);
    try {
      this.message.set(await action());
      this.failed.set(false);
      await this.load();
    } catch (error) {
      this.failed.set(true);
      this.message.set(describe(error));
    } finally {
      this.busy.set(false);
    }
  }

  private async load(): Promise<void> {
    try {
      this.plugins.set(await this.api.plugins());
      this.unreachable.set(false);
    } catch {
      this.unreachable.set(true);
    }
  }
}

function describe(error: unknown): string {
  const detail = (error as { error?: { detail?: string } } | null)?.error?.detail;
  return detail ?? (error instanceof Error ? error.message : String(error));
}

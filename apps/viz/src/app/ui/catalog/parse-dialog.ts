import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, model, signal, viewChild } from '@angular/core';

import { type Listing, type Place, ApiService } from '../../services/api.service';
import { AuthService } from '../../services/auth.service';
import { AnalysisService } from '../../services/analysis.service';
import { CatalogService } from '../../services/catalog.service';
import { splitDatabaseAddress } from '../../services/database-address';
import { LayoutService } from '../../services/layout.service';
import { CheckField } from '../../shared/ui/check-field';
import { CatalogPanel } from './catalog-panel';

const LANGUAGES = ['python', 'typescript', 'rust', 'java', 'cpp', 'glsl', 'slang', 'sql'] as const;

const SKIPPABLE = [
  { id: 'tests', label: 'Skip tests', globs: ['tests/', 'test/', '__tests__/', '*.test.*', '*.spec.*'] },
  { id: 'build', label: 'Skip build output', globs: ['dist/', 'build/', 'out/', 'venv/'] },
] as const;

/** Same rule as the server: a folder name turned into a project name. */
const projectName = (path: string): string =>
  (path.split(/[\\/]/).filter(Boolean).at(-1) ?? '').replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 64);

/** Repositories to try the parser and the rendering on. */
const EXAMPLES = [
  { label: 'flask · Python', uri: 'https://github.com/pallets/flask' },
  { label: 'zod · TypeScript', uri: 'https://github.com/colinhacks/zod' },
  { label: 'ripgrep · Rust', uri: 'https://github.com/BurntSushi/ripgrep' },
  { label: 'gson · Java', uri: 'https://github.com/google/gson' },
  { label: 'fmt · C++', uri: 'https://github.com/fmtlib/fmt' },
  { label: 'lygia · GLSL', uri: 'https://github.com/patriciogonzalezvivo/lygia' },
  { label: 'slangpy-samples · Slang', uri: 'https://github.com/shader-slang/slangpy-samples' },
  { label: 'northwind · SQL (PostgreSQL)', uri: 'https://github.com/pthom/northwind_psql' },
  { label: 'employees · SQL (MySQL)', uri: 'https://github.com/datacharmer/test_db' },
] as const;

const HTTPS_REPOSITORY = /^https:\/\/[^\s/?#]+\/\S+$/;
/** Same rule as the server: `https://host/team/app.git` is named `app`. */
const repositoryName = (uri: string): string => projectName((uri.split(/[?#]/)[0] ?? '').replace(/\/+$/, '').replace(/\.git$/, ''));

/** A database server; a driver after the engine, as SQLAlchemy writes it (`postgresql+psycopg://`), is left out. */
const DATABASE = /^(postgres|postgresql|mysql|mariadb)(\+\w+)?:\/\/\S+$/i;
/** A SQLite file: its address (`sqlite:///C:/data/shop.db`), or simply its path on the machine of the server. */
const SQLITE = /^sqlite(\+\w+)?:.+|\.(db|sqlite|sqlite3|db3)$/i;

/** Same rule as the server: the server, its port and the database (`localhost-5432-shop`), or the name of a SQLite file. */
const databaseName = (address: string): string => {
  if (SQLITE.test(address)) return projectName(decodeURIComponent(address.split('?')[0] ?? '').replace(/\.[^./\\]+$/, ''));
  try {
    const url = new URL(address.replace(/^(\w+)\+\w+:/, '$1:'));
    const port = url.port || (url.protocol.startsWith('postgres') ? '5432' : '3306');
    const database = url.pathname.split('/').find(Boolean);
    return projectName([url.hostname.replace(/^\[|\]$/g, ''), port, database && decodeURIComponent(database)].filter(Boolean).join('-'));
  } catch {
    return '';
  }
};

/** Popup to open a project: a code base (a folder of the machine, picked in a file explorer, or a git repository the server downloads), or the data model of a database. */
@Component({
  selector: 'cv-parse-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, CatalogPanel],
  styles: `
    dialog {
      width: min(640px, 94vw);
      max-height: 90vh;
      padding: 0;
      border: 1px solid var(--border);
      border-radius: 8px;
      color: var(--text);
      background: #22252c;
      box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
    }
    dialog::backdrop {
      background: rgba(0, 0, 0, 0.55);
    }
    .body {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      padding: 1rem;
    }
    header,
    footer,
    .places,
    .location,
    .options {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    header {
      justify-content: space-between;
    }
    footer {
      justify-content: flex-end;
    }
    h3 {
      margin: 0;
    }
    .path {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      direction: rtl;
      text-align: left;
    }
    .folders {
      display: flex;
      flex-direction: column;
      height: 240px;
      overflow: auto;
      border: 1px solid var(--border);
      border-radius: 6px;
    }
    .folder {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0.3rem 0.6rem;
      border: 0;
      border-radius: 0;
      text-align: left;
      background: transparent;
    }
    .folder:hover {
      background: rgba(255, 255, 255, 0.08);
    }
    .projects {
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
      max-height: 280px;
      padding-top: 0.6rem;
      overflow-y: auto;
      border-top: 1px solid var(--border);
    }
    .public {
      display: flex;
      flex-direction: column;
      gap: 0.3rem;
      padding: 0.5rem 0.7rem;
      border: 1px solid #f0c04a;
      border-radius: 6px;
    }
    .selection {
      margin: 0;
    }
    .sources button.active {
      border-color: var(--accent, #4f8cff);
    }
    .repository {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .repository input[type='text'] {
      width: 100%;
      box-sizing: border-box;
    }
  `,
  template: `
    <dialog #dialog aria-label="Open a project" (close)="open.set(false)" (click)="closeOnBackdrop($event)">
      <div class="body">
        <header>
          <h3>Open a project</h3>
          <button type="button" title="Close" (click)="open.set(false)">×</button>
        </header>

        <div class="options sources">
          @if (auth.can('serverFiles')) {
            <button type="button" [class.active]="source() === 'folder'" (click)="showFolders()">Folder of this machine</button>
          }
          <button type="button" [class.active]="source() === 'git'" (click)="source.set('git')">Git repository</button>
          @if (auth.can('databases')) {
            <button type="button" [class.active]="source() === 'database'" (click)="source.set('database')">Database</button>
          }
        </div>

        @if (source() === 'git') {
          <div class="repository">
            <input type="text" placeholder="https://github.com/team/app" aria-label="Repository address" [value]="uri()" (input)="uri.set($any($event.target).value)" />
            <input type="text" placeholder="Branch or tag (default: the one the repository offers)" aria-label="Branch or tag" [value]="reference()" (input)="reference.set($any($event.target).value)" />
            <div class="options">
              <span class="muted">Try:</span>
              @for (example of examples; track example.uri) {
                <button type="button" (click)="uri.set(example.uri)">{{ example.label }}</button>
              }
            </div>
            <p class="muted">The server downloads the last commit into a temporary folder, parses it, and deletes it: only the graph is kept.</p>
          </div>
        } @else if (source() === 'database') {
          <div class="repository">
            <input type="text" placeholder="postgres://host:5432/shop · mysql://host/shop · C:\data\shop.db" aria-label="Database address" [value]="database()" (input)="typeAddress($any($event.target).value)" />
            <div class="options">
              <input type="text" placeholder="User (optional, the stored one is used)" aria-label="Database user" autocomplete="off" [value]="user()" (input)="user.set($any($event.target).value)" />
              <input type="password" placeholder="Password (optional, the stored one is used)" aria-label="Database password" autocomplete="off" [value]="password()" (input)="password.set($any($event.target).value)" />
            </div>
            <p class="muted">The server reads the catalogue of the database (schemas, tables, views, columns, keys), never its rows. A user or a password, given here or in the address, is sent once: the server keeps them in the keyring of its operating system and reads the model again with them, so they are never shown. A SQLite file is given by its path on the machine of the server.</p>
          </div>
        } @else {
          <div class="places">
            @for (place of places(); track place.path) {
              <button type="button" (click)="go(place.path)">{{ place.name }}</button>
            }
          </div>

          <div class="location">
            <button type="button" title="Parent folder" [disabled]="!listing()?.parent" (click)="go(listing()?.parent ?? undefined)">↑</button>
            <span class="path" [title]="listing()?.path ?? ''">{{ listing()?.path }}</span>
          </div>

          <div class="folders">
            @for (folder of listing()?.folders; track folder.path) {
              <button type="button" class="folder" (click)="go(folder.path)">
                <span>📁 {{ folder.name }}</span>
                @if (folder.project) {
                  <span class="tag">project</span>
                }
              </button>
            } @empty {
              <p class="muted">{{ error() ?? (loading() ? 'Loading…' : 'No sub-folder.') }}</p>
            }
          </div>
        }

        @if (source() !== 'database') {
          <div class="options">
            @for (language of languages; track language) {
              <cv-check [label]="language" [checked]="selected().includes(language)" (checkedChange)="toggle(language, $event)" />
            }
          </div>
          <div class="options">
            @for (group of skippable; track group.id) {
              <cv-check [label]="group.label" [checked]="skipped().includes(group.id)" (checkedChange)="skip(group.id, $event)" />
            }
            <cv-check label="Follow .gitignore" [checked]="gitignore()" (checkedChange)="gitignore.set($event)" />
          </div>
        }

        <p class="muted selection">
          Project <strong>{{ name() }}</strong>
          @if (replaces()) {
            (replaces the existing graph)
          }
        </p>

        @if (auth.guest()) {
          <div class="public" role="alert">
            <strong>Your project will be visible to everyone.</strong> Guests share one space: do not import private code.
            It is removed after 7 days.
            <cv-check label="I understand" [checked]="accepted()" (checkedChange)="accepted.set($event)" />
          </div>
        }

        @if (analysis.job(); as job) {
          <p class="muted step">
            {{ job.name }}: {{ job.status === 'running' ? 'running' : job.status === 'done' ? 'done, opened in a tab' : 'failed' }}
          </p>
          <pre class="log" [class.failed]="job.status === 'failed'">{{ job.log }}</pre>
        }
        <footer>
          <button type="button" (click)="open.set(false)">Close</button>
          <button type="button" class="primary" [disabled]="analysis.busy() || !ready() || (auth.guest() && !accepted())" (click)="run()">
            {{ analysis.busy() ? 'Running…' : 'Run' }}
          </button>
        </footer>

        <section class="projects">
          <cv-catalog-panel />
        </section>
      </div>
    </dialog>
  `,
})
export class ParseDialog {
  protected readonly analysis = inject(AnalysisService);
  protected readonly auth = inject(AuthService);
  /** A guest has to accept that the project is public before each import. */
  protected readonly accepted = signal(false);
  private readonly api = inject(ApiService);
  private readonly catalog = inject(CatalogService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly open = model(false);

  protected readonly languages = LANGUAGES;
  protected readonly skippable = SKIPPABLE;
  protected readonly selected = signal<readonly string[]>([...LANGUAGES]);
  protected readonly skipped = signal<readonly string[]>([]);
  protected readonly gitignore = signal(true);

  protected readonly listing = signal<Listing | null>(null);
  protected readonly places = signal<readonly Place[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly layout = inject(LayoutService);
  protected readonly source = this.layout.parseSource;
  protected readonly examples = EXAMPLES;
  protected readonly uri = signal('');
  protected readonly reference = signal('');
  protected readonly database = this.layout.parseDatabase;
  protected readonly user = this.layout.parseUser;
  protected readonly password = signal('');

  /** The address as it is typed: a user or a password in it moves to its own field, so that the address never shows them. */
  protected typeAddress(text: string): void {
    const { address, user, password } = splitDatabaseAddress(text);
    this.database.set(address === text.trim() ? text : address);
    if (user) this.user.set(user);
    if (password) this.password.set(password);
  }

  protected readonly ready = computed(() => {
    switch (this.source()) {
      case 'git':
        return HTTPS_REPOSITORY.test(this.uri().trim());
      case 'database':
        return DATABASE.test(this.database().trim()) || SQLITE.test(this.database().trim());
      default:
        return !!this.listing();
    }
  });
  protected readonly name = computed(() => {
    switch (this.source()) {
      case 'git':
        return repositoryName(this.uri().trim());
      case 'database':
        return databaseName(this.database().trim());
      default:
        return projectName(this.listing()?.path ?? '');
    }
  });
  protected readonly replaces = computed(() => this.catalog.find(this.name()) !== undefined);

  protected showFolders(): void {
    this.source.set('folder');
    if (!this.listing()) void this.start();
  }

  constructor() {
    effect(() => {
      // the folders of the server are not everyone's to see
      if (this.source() === 'folder' && !this.auth.can('serverFiles')) this.source.set('git');
    });
    effect(() => {
      const dialog = this.dialog().nativeElement;
      if (this.open()) {
        if (!dialog.open) dialog.showModal();
        if (this.source() === 'folder' && this.auth.can('serverFiles')) void this.start();
      } else if (dialog.open) {
        dialog.close();
      }
    });
  }

  protected closeOnBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) this.open.set(false);
  }

  protected async go(path?: string): Promise<void> {
    this.loading.set(true);
    try {
      this.listing.set(await this.api.browse(path));
      this.error.set(null);
    } catch (error) {
      this.error.set((error as { error?: { detail?: string } })?.error?.detail ?? 'The code-parser server is unreachable.');
    } finally {
      this.loading.set(false);
    }
  }

  protected toggle(language: string, enabled: boolean): void {
    this.selected.update((current) => (enabled ? [...current, language] : current.filter((l) => l !== language)));
  }

  protected skip(id: string, enabled: boolean): void {
    this.skipped.update((current) => (enabled ? [...current, id] : current.filter((s) => s !== id)));
  }

  protected async run(): Promise<void> {
    if (this.auth.guest() && !this.accepted()) return;
    this.accepted.set(false);
    if (this.source() === 'database') return this.explore();
    const folder = this.listing()?.path;
    const git = this.source() === 'git';
    if (!this.ready() || this.analysis.busy() || (!git && !folder)) return;
    await this.analysis.start({
      root: git ? '' : (folder ?? ''),
      ...(git ? { git: this.uri().trim(), ...(this.reference().trim() ? { reference: this.reference().trim() } : {}) } : {}),
      name: '',
      langs: this.selected().length === LANGUAGES.length ? [] : [...this.selected()],
      exclude: SKIPPABLE.filter(({ id }) => this.skipped().includes(id)).flatMap(({ globs }) => globs),
      gitignore: this.gitignore(),
    });
    if (this.analysis.job()?.status === 'done') this.open.set(false);
  }

  private async explore(): Promise<void> {
    if (!this.ready() || this.analysis.busy()) return;
    const typed = splitDatabaseAddress(this.database());
    const password = this.password() || typed.password || '';
    const user = this.user().trim() || typed.user || '';
    this.password.set('');
    this.user.set('');
    await this.analysis.start({ root: '', database: typed.address, ...(user ? { user } : {}), ...(password ? { password } : {}), name: '', langs: [], exclude: [], gitignore: true });
    if (this.analysis.job()?.status === 'done') this.open.set(false);
  }

  private async start(): Promise<void> {
    if (this.places().length === 0) this.places.set(await this.api.places().catch(() => []));
    if (this.listing() === null) await this.go();
  }
}

import { Injectable, signal } from '@angular/core';

const STORAGE_KEY = 'code-analyzer.server-url';
/** Empty: the server of the page itself, which the dev server proxies to http://127.0.0.1:4201. */
export const DEFAULT_SERVER_URL = '';
const PROBE_TIMEOUT_MS = 3000;
const WATCH_MS = 4000;

export type ServerStatus = 'unknown' | 'connecting' | 'connected' | 'unreachable';

/** Where the code-parser server is, and whether it answers: it can be started, stopped or changed while the viewer runs. */
@Injectable({ providedIn: 'root' })
export class ServerService {
  readonly url = signal(read());
  readonly status = signal<ServerStatus>('unknown');
  /** Goes up each time a connection is made: what was read from the server before is out of date. */
  readonly connections = signal(0);

  /** The address of a path of the API (`api/projects`) on the server. */
  resolve(path: string): string {
    return this.url() === '' ? path : `${this.url()}/${path}`;
  }

  /** Asks the server now and then, so that its start, its stop or its return show without any action. */
  watch(everyMs = WATCH_MS): void {
    setInterval(() => void this.refresh(), everyMs);
  }

  private async refresh(): Promise<void> {
    if (this.status() === 'connecting') return;
    const answers = await this.answers(this.url());
    if (answers && this.status() !== 'connected') {
      this.status.set('connected');
      this.connections.update((count) => count + 1);
    } else if (!answers && this.status() === 'connected') {
      this.status.set('unreachable');
    }
  }

  private async answers(url: string): Promise<boolean> {
    try {
      const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
      return response.ok;
    } catch {
      return false;
    }
  }

  /** Connects to `address`, the current one by default; it becomes the server in use only if it answers. */
  async connect(address: string = this.url()): Promise<boolean> {
    const url = normalise(address);
    this.status.set('connecting');
    if (!(await this.answers(url))) {
      this.status.set('unreachable');
      return false;
    }
    this.url.set(url);
    store(url);
    this.status.set('connected');
    this.connections.update((count) => count + 1);
    return true;
  }
}

export function normalise(address: string): string {
  const trimmed = address.trim().replace(/\/+$/, '');
  if (trimmed === '') return DEFAULT_SERVER_URL;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

function read(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? DEFAULT_SERVER_URL;
  } catch {
    return DEFAULT_SERVER_URL;
  }
}

function store(url: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, url);
  } catch {
    // storage can be refused: the address then lasts for the session only
  }
}

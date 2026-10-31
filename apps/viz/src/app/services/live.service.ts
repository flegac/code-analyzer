import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';

import { type CodeEdge, type CodeGraph, type CodeNode, parseCodeGraph } from '../core/graph/code-graph';
import { ProjectService } from './project.service';
import { TabsService } from './tabs.service';

export type LiveStatus = 'offline' | 'connecting' | 'live';

interface GraphDelta {
  nodes: CodeNode[];
  removedNodes: string[];
  edges: CodeEdge[];
  removedEdges: { source: string; target: string; kind: string }[];
}

interface Change {
  revision: number;
  files: string[];
  delta: GraphDelta;
}

export interface TextEdit {
  start: number;
  end: number;
  text: string;
}

type ServerMessage =
  | { type: 'snapshot'; project: string; revision: number; graph: unknown }
  | { type: 'delta'; project: string; change: Change }
  | { type: 'file'; project: string; path: string; text: string; revision: number }
  | { type: 'edited'; project: string; path: string; revision: number }
  | { type: 'error'; project?: string; message: string };

const PUBLISH_DELAY_MS = 120;
const MAX_RETRY_MS = 10_000;

const edgeKey = (edge: { source: string; target: string; kind: string }) => `${edge.source}\u0000${edge.target}\u0000${edge.kind}`;

/**
 * Keeps the open project in step with the code on disk. The server watches the folder, parses what
 * changed incrementally and pushes graph deltas over a WebSocket; they are merged into the graph the
 * viewer shows, which then flows through the pipeline again. Edits go back the same way.
 */
@Injectable({ providedIn: 'root' })
export class LiveService {
  private readonly projects = inject(ProjectService);
  private readonly tabs = inject(TabsService);
  private readonly document = inject(DOCUMENT);

  readonly status = signal<LiveStatus>('offline');
  /** Revision of the server's graph that the viewer has merged. */
  readonly revision = signal(0);
  /** Files whose text changed in the last update. */
  readonly changedFiles = signal<readonly string[]>([]);

  private socket: WebSocket | null = null;
  private followed: string | null = null;
  private base: CodeGraph | null = null;
  private nodes = new Map<string, CodeNode>();
  private edges = new Map<string, CodeEdge>();
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private publishTimer: ReturnType<typeof setTimeout> | undefined;
  private attempts = 0;
  private pending = new Map<string, (message: ServerMessage) => void>();

  /** Follows a project of the catalogue; the previous one is dropped. */
  follow(project: string): void {
    if (this.followed === project && this.socket) return;
    this.release();
    this.followed = project;
    this.connect();
  }

  /** Stops following; the connection closes. */
  unfollow(): void {
    this.release();
    this.followed = null;
    this.socket?.close();
    this.socket = null;
    clearTimeout(this.retryTimer);
    this.status.set('offline');
  }

  /** The text of a file of the followed project, as the server has it. */
  openFile(path: string): Promise<string> {
    return this.request({ type: 'open', path }, 'file').then((message) => (message.type === 'file' ? message.text : ''));
  }

  /** Applies edits (UTF-8 byte offsets) to a file of the followed project; resolves with the new revision. */
  edit(path: string, changes: readonly TextEdit[]): Promise<number> {
    return this.request({ type: 'edit', path, changes }, 'edited').then((message) => (message.type === 'edited' ? message.revision : 0));
  }

  /** Replaces the whole text of a file of the followed project. */
  replace(path: string, text: string): Promise<number> {
    return this.request({ type: 'replace', path, text }, 'edited').then((message) => (message.type === 'edited' ? message.revision : 0));
  }

  private request(body: Record<string, unknown>, expected: ServerMessage['type']): Promise<ServerMessage> {
    return new Promise((resolve, reject) => {
      if (!this.followed || this.socket?.readyState !== WebSocket.OPEN) {
        reject(new Error('Not connected to the server'));
        return;
      }
      const key = `${expected}:${body['path'] as string}`;
      this.pending.set(key, resolve);
      this.send({ ...body, project: this.followed });
      setTimeout(() => {
        if (this.pending.delete(key)) reject(new Error('The server did not answer'));
      }, 10_000);
    });
  }

  private connect(): void {
    if (!this.followed) return;
    const url = new URL('api/ws', this.document.baseURI);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';

    this.status.set('connecting');
    const socket = new WebSocket(url);
    this.socket = socket;
    socket.onopen = () => {
      this.attempts = 0;
      this.status.set('live');
      this.send({ type: 'subscribe', project: this.followed });
    };
    socket.onmessage = (event) => this.onMessage(JSON.parse(event.data as string) as ServerMessage);
    socket.onerror = () => socket.close();
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.status.set('offline');
      this.scheduleRetry();
    };
  }

  private scheduleRetry(): void {
    if (!this.followed) return;
    this.attempts += 1;
    const delay = Math.min(MAX_RETRY_MS, 500 * 2 ** this.attempts);
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  private send(message: Record<string, unknown>): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  private release(): void {
    if (this.followed) this.send({ type: 'unsubscribe', project: this.followed });
    clearTimeout(this.publishTimer);
    this.base = null;
    this.nodes.clear();
    this.edges.clear();
    this.revision.set(0);
  }

  private onMessage(message: ServerMessage): void {
    if (message.type === 'error') {
      console.warn(`live: ${message.message}`);
      return;
    }
    if (message.type === 'file' || message.type === 'edited') {
      this.pending.get(`${message.type}:${message.path}`)?.(message);
      this.pending.delete(`${message.type}:${message.path}`);
      return;
    }
    if (message.project !== this.followed) return;
    if (message.type === 'snapshot') this.onSnapshot(message.revision, message.graph);
    else this.onDelta(message.change);
  }

  private onSnapshot(revision: number, document: unknown): void {
    let graph: CodeGraph;
    try {
      graph = parseCodeGraph(document);
    } catch (error) {
      console.warn(`live: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    this.base = graph;
    this.nodes = new Map(graph.nodes.map((node) => [node.id, node] as const));
    this.edges = new Map(graph.edges.map((edge) => [edgeKey(edge), edge] as const));
    this.revision.set(revision);
    if (!this.showsSameShape(graph)) this.publish();
  }

  private onDelta(change: Change): void {
    if (!this.base || change.revision <= this.revision()) return;
    const { delta } = change;
    for (const id of delta.removedNodes) this.nodes.delete(id);
    for (const node of delta.nodes) this.nodes.set(node.id, node);
    for (const edge of delta.removedEdges) this.edges.delete(edgeKey(edge));
    for (const edge of delta.edges) this.edges.set(edgeKey(edge), edge);
    this.revision.set(change.revision);
    this.changedFiles.set(change.files);
    this.publishTimer ??= setTimeout(() => this.publish(), PUBLISH_DELAY_MS);
  }

  /** The snapshot a project opens with usually equals the graph already loaded: nothing to redraw then. */
  private showsSameShape(graph: CodeGraph): boolean {
    const shown = this.projects.project()?.graph;
    if (!shown || shown.nodes.length !== graph.nodes.length || shown.edges.length !== graph.edges.length) return false;
    const ids = new Set(shown.nodes.map((node) => node.id));
    const keys = new Set(shown.edges.map(edgeKey));
    return graph.nodes.every((node) => ids.has(node.id)) && graph.edges.every((edge) => keys.has(edgeKey(edge)));
  }

  private publish(): void {
    this.publishTimer = undefined;
    const base = this.base;
    const name = this.followed;
    const current = this.projects.project();
    if (!base || !name || !current || current.name !== name) return;

    const next = current.derive({ ...base, nodes: [...this.nodes.values()], edges: [...this.edges.values()] });
    this.projects.project.set(next);
    const tab = this.tabs.find(name);
    if (tab?.loaded) tab.loaded = { ...tab.loaded, project: next };
  }
}

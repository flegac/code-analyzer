import type { CodeGraph } from '../../../graph/model/code-graph';
import type { Placement, PlacementOptions } from './placement';
import type { PlacementRunner } from './placement-runner';
import { type PlacementWire, fromWire } from './placement-wire';

export interface PlacementJob {
  id: number;
  graph: CodeGraph;
  options: PlacementOptions;
  signature: string;
}

export interface PlacementDone {
  id: number;
  wire?: PlacementWire;
  error?: string;
}

interface Waiting {
  job: PlacementJob;
  resolve: (placement: Placement | null) => void;
  reject: (error: Error) => void;
}

/**
 * Has placements worked out by a worker, off the thread that draws: one at a time, and only the last one asked for
 * while one was being worked out (the ones asked for in between give null). Without a worker (tests, a page that
 * cannot start one) they are worked out right away.
 */
export class PlacementClient {
  private readonly worker: Worker | null;
  /** Without a worker, the layout code is only loaded the first time it is needed: it stays out of the first bundle. */
  private runner: Promise<PlacementRunner> | null = null;
  private running: Waiting | null = null;
  private next: Waiting | null = null;
  private count = 0;

  constructor(makeWorker: () => Worker | null) {
    this.worker = makeWorker();
    this.worker?.addEventListener('message', ({ data }: MessageEvent<PlacementDone>) => this.done(data));
    this.worker?.addEventListener('error', (event) => this.failed(new Error(event.message)));
  }

  place(graph: CodeGraph, options: PlacementOptions, signature: string): Promise<Placement | null> {
    const job = { id: ++this.count, graph, options, signature };
    if (!this.worker) {
      this.runner ??= import('./placement-runner').then(({ PlacementRunner }) => new PlacementRunner());
      return this.runner.then((runner) => runner.run(graph, options, signature));
    }
    return new Promise((resolve, reject) => {
      this.next?.resolve(null);
      this.next = { job, resolve, reject };
      if (!this.running) this.start();
    });
  }

  private start(): void {
    this.running = this.next;
    this.next = null;
    if (this.running) this.worker!.postMessage(this.running.job);
  }

  private done({ id, wire, error }: PlacementDone): void {
    const running = this.running;
    if (!running || running.job.id !== id) return;
    if (error !== undefined || !wire) running.reject(new Error(error ?? 'no placement'));
    else running.resolve(this.next ? null : fromWire(wire));
    this.start();
  }

  private failed(error: Error): void {
    this.running?.reject(error);
    this.start();
  }
}

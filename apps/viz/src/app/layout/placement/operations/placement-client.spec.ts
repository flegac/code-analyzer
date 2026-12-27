import { describe, expect, it } from 'vitest';

import type { CodeGraph } from '../../../graph/model/code-graph';
import { type PlacementJob, PlacementClient } from './placement-client';
import type { PlacementWire } from './placement-wire';

const graph: CodeGraph = { nodes: [], edges: [] } as unknown as CodeGraph;
const options = { systems: 'whole', depth: 1, unit: 1, gap: 1, minSize: 4, layerOf: {}, groupAttribute: null } as const;
const wire = (x: number): PlacementWire => ({
  kind: 'whole',
  systems: [],
  solarClusters: [],
  blocks: [],
  languageBoxes: [],
  positions: new Map([['a', { x, y: 0, z: 0 }]]),
  systemOfId: new Map(),
  blockOfId: new Map(),
  open: new Map([['a', { x, y: 0, z: 0 }]]),
  closed: new Map(),
});

/** A worker that answers when told to. */
class FakeWorker extends EventTarget {
  readonly jobs: PlacementJob[] = [];
  postMessage(job: PlacementJob): void {
    this.jobs.push(job);
  }
  answer(x: number): void {
    const job = this.jobs.shift()!;
    this.dispatchEvent(new MessageEvent('message', { data: { id: job.id, wire: wire(x) } }));
  }
}

describe('PlacementClient', () => {
  it('works a placement out right away without a worker', async () => {
    const placement = await new PlacementClient(() => null).place(graph, options, 's');
    expect(placement?.kind).toBe('whole');
  });

  it('gives the placement back from the worker, its lookups rebuilt', async () => {
    const worker = new FakeWorker();
    const client = new PlacementClient(() => worker as unknown as Worker);
    const pending = client.place(graph, options, 's');
    worker.answer(7);
    expect((await pending)?.positionOf('a')?.x).toBe(7);
  });

  it('works out only the last of the placements asked for while one is running', async () => {
    const worker = new FakeWorker();
    const client = new PlacementClient(() => worker as unknown as Worker);
    const first = client.place(graph, options, 'a');
    const skipped = client.place(graph, options, 'b');
    const last = client.place(graph, options, 'c');
    worker.answer(1);
    expect(await first).toBeNull();
    expect(await skipped).toBeNull();
    expect(worker.jobs.map((job) => job.signature)).toEqual(['c']);
    worker.answer(3);
    expect((await last)?.positionOf('a')?.x).toBe(3);
  });
});

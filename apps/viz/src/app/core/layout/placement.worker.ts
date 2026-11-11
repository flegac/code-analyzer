/// <reference lib="webworker" />

import type { PlacementDone, PlacementJob } from './placement-client';
import { PlacementRunner } from './placement-runner';
import { toWire } from './placement-wire';

const runner = new PlacementRunner();

addEventListener('message', ({ data }: MessageEvent<PlacementJob>) => {
  let done: PlacementDone;
  try {
    done = { id: data.id, wire: toWire(runner.run(data.graph, data.options, data.signature), data.graph) };
  } catch (error) {
    done = { id: data.id, error: String(error) };
  }
  postMessage(done);
});

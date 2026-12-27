import type { CodeGraph } from '../../../graph/model/code-graph';
import { splitTests } from '../../../graph/model/test-nodes';
import { addTests } from './place-tests';
import { placeWithoutTests } from './place-projects';
import type { Placement, PlacementOptions } from './placement';

/**
 * Works placements out, keeping the layout of the code without its tests while the code and the settings are the
 * same: showing the tests again moves nothing. `signature` stands for the options.
 */
export class PlacementRunner {
  private code: { key: string; placement: Placement } | null = null;

  run(graph: CodeGraph, options: PlacementOptions, signature: string): Placement {
    const { rest, tests } = splitTests(graph);
    // a placement taken on from an earlier one is worked out each time: it is what improves it
    if (options.seed) return tests.length === 0 ? placeWithoutTests(rest, options) : addTests(placeWithoutTests(rest, options), tests, graph.edges, options.unit);
    const key = `${signature}\u0000${JSON.stringify(rest.nodes)}\u0000${JSON.stringify(rest.edges)}`;
    if (this.code?.key !== key) this.code = { key, placement: placeWithoutTests(rest, options) };
    return tests.length === 0 ? this.code.placement : addTests(this.code.placement, tests, graph.edges, options.unit);
  }
}

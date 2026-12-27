import { describe, expect, it } from 'vitest';

import { type Run, laneRibbon, ribbons } from './link-nudge';

/** A link leaving a card on the left at height `ca` and reaching one on the right at height `cb`, turning on `line`. */
const run = (index: number, line: number, ca: number, cb: number): Run => ({ index, line, sa: 0, ca, sb: 100, cb });

describe('ribbons', () => {
  it('groups the runs that stand near each other over a common stretch, and leaves the others', () => {
    const groups = ribbons([run(0, 50, 0, 40), run(1, 52, 5, 45), run(2, 200, 0, 40), run(3, 51, 100, 140)], 8);
    expect(groups.map((group) => group.map((item) => item.index).sort())).toEqual([[0, 1]]);
  });
});

describe('laneRibbon', () => {
  it('spaces the runs evenly around their mean, none left on another', () => {
    const lines = laneRibbon([run(0, 50, 0, 40), run(1, 50.5, 2, 42), run(2, 51, 4, 44)], 2, () => true)!;
    const values = [...lines.values()].sort((a, b) => a - b);
    expect(values[1] - values[0]).toBeCloseTo(2);
    expect(values[2] - values[1]).toBeCloseTo(2);
    expect(values[1]).toBeCloseTo(50.5);
  });

  it('orders the lanes so that the links do not cross', () => {
    // two links going down the same corridor: one must turn before the other, or they cross
    const upper = run(0, 50, 40, 0);
    const lower = run(1, 50, 20, -20);
    const lines = laneRibbon([upper, lower], 2, () => true)!;
    // the link that starts lower turns first: the other one then passes above its run
    expect(lines.get(lower.index)!).toBeLessThan(lines.get(upper.index)!);
    expect(lines.get(upper.index)).not.toBe(lines.get(lower.index));
  });

  it('leaves the ribbon alone when a lane does not fit', () => {
    expect(laneRibbon([run(0, 50, 0, 40), run(1, 50, 2, 42)], 2, (_, line) => line > 50)).toBeNull();
  });
});

describe('routeShapes ribbons', () => {
  it('runs the links of one corridor on evenly spaced, distinct lines', async () => {
    const THREE = await import('three');
    const { GraphNode } = await import('../../graph/model/graph-node');
    const { routeShapes } = await import('./link-routing');
    const card = (id: string, x: number, y: number) => {
      const node = new GraphNode(id);
      Object.assign(node, { x, y, z: 0 });
      node.write('radius', 1);
      node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => ({ width: 10, height: 6 }) } as never;
      return node;
    };
    const sources = Array.from({ length: 6 }, (_, at) => card(`s${at}`, 0, at * 12));
    const targets = Array.from({ length: 6 }, (_, at) => card(`t${at}`, 200, 100 + at * 12));
    const links = sources.map((source, at) => ({ source, target: targets[5 - at] }));
    const shapes = routeShapes(links, [...sources, ...targets], { right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) }, 1);
    const lines = shapes.flatMap((shape) => (shape?.kind === 'joint' ? [shape.joint] : [])).sort((a, b) => a - b);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    lines.slice(1).forEach((line, at) => expect(line - lines[at]).toBeGreaterThanOrEqual(3 - 1e-6));
  });
});

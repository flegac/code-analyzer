import { describe, expect, it } from 'vitest';

import type { CodeGraph } from '../../../graph/model/code-graph';
import type { SphereSystem } from '../../clusters/spheres/sphere-systems';
import type { Placement } from './placement';
import { fromWire, toWire } from './placement-wire';

const system: SphereSystem = { id: 's', center: { x: 0, y: 0, z: 0 }, radii: [1], nodeCount: 2 };
const placement: Placement = {
  kind: 'hierarchy',
  systems: [system],
  solarClusters: [],
  blocks: [],
  languageBoxes: [],
  positions: new Map([['a.b', { x: 2, y: 0, z: 0 }]]),
  systemOf: (id) => (id === 'a.b' ? system : undefined),
  blockOf: (id) => (id === 'a.b' ? 'p' : id === 'a' ? null : undefined),
  positionOf: (id, closed = false) => (id === 'a' ? { x: 1, y: 1, z: 0 } : id === 'a.b' ? (closed ? { x: 5, y: 0, z: 0 } : { x: 2, y: 0, z: 0 }) : undefined),
};
const graph = { nodes: [{ id: 'a.b' }], edges: [] } as unknown as CodeGraph;

describe('placement wire', () => {
  it('gives back the same lookups after a structured clone, the systems shared', () => {
    const back = fromWire(structuredClone(toWire(placement, graph)));
    expect(back.positionOf('a')).toEqual({ x: 1, y: 1, z: 0 });
    expect(back.positionOf('a.b')).toEqual({ x: 2, y: 0, z: 0 });
    expect(back.positionOf('a.b', true)).toEqual({ x: 5, y: 0, z: 0 });
    expect(back.systemOf('a.b')).toBe(back.systems[0]);
    expect(back.systemOf('a')).toBe(undefined);
    expect(back.blockOf('a.b')).toBe('p');
    expect(back.blockOf('a')).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';

import { GraphNode } from '../../../graph/model/graph-node';
import type { SphereSystem } from '../../clusters/spheres/sphere-systems';
import { orientVertically } from './orient';

const system: SphereSystem = { id: 'a', center: { x: 0, y: 0, z: 0 }, radii: [5, 10], nodeCount: 3 };
const node = (id: string, kind: string, y: number): GraphNode => {
  const made = new GraphNode(id);
  made.write('kind', kind);
  Object.assign(made, { x: 3, y, z: 0 });
  return made;
};

describe('orientVertically', () => {
  it('puts the API above the operations and the operations above the data', () => {
    const [api, operation, data] = [node('i', 'interface', 0), node('f', 'function', 0), node('d', 'field', 0)];
    orientVertically([api, operation, data], () => system, new Set());
    expect(api.y).toBeGreaterThan(operation.y);
    expect(operation.y).toBeGreaterThan(data.y);
  });

  it('leaves alone what is set aside', () => {
    const api = node('i', 'interface', 2);
    orientVertically([api], () => system, new Set(['i']));
    expect(api.y).toBe(2);
  });
});

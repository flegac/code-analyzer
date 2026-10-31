import { describe, expect, it } from 'vitest';

import { EDGE_KINDS, NODE_KINDS } from './graph/code-graph';
import { PERSPECTIVES } from './perspectives';

describe('perspectives', () => {
  it('have unique ids and only use known kinds', () => {
    expect(new Set(PERSPECTIVES.map((perspective) => perspective.id)).size).toBe(PERSPECTIVES.length);
    for (const perspective of PERSPECTIVES) {
      expect(perspective.nodeKinds.every((kind) => NODE_KINDS.includes(kind))).toBe(true);
      expect(perspective.edgeKinds.every((kind) => EDGE_KINDS.includes(kind))).toBe(true);
    }
  });

  it('show the hierarchy alone for the actual structure', () => {
    const structure = PERSPECTIVES.find((perspective) => perspective.id === 'structure');

    expect(structure?.edgeKinds).toEqual([]);
    expect(structure?.nodeKinds).toContain('package');
  });

  it('draw data and operations alike for the data-oriented reading', () => {
    const dataOriented = PERSPECTIVES.find((perspective) => perspective.id === 'data-oriented');

    expect(dataOriented?.visual?.types?.merge).toEqual({ data: true, transformations: true });
    expect(dataOriented?.edgeKinds).toEqual(['reads', 'writes', 'calls']);
  });
});

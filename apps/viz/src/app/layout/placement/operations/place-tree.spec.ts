import { describe, expect, it } from 'vitest';

import { type CodeGraph, type CodeNode, SCHEMA } from '../../../graph/model/code-graph';
import { placeGraph } from './place-projects';

const node = (id: string, project: string, file: string): CodeNode => ({ id, kind: 'function', name: id, loc: { file, line: 1 }, attrs: { project } }) as unknown as CodeNode;

describe('placeGraph as a tree', () => {
  const graph: CodeGraph = {
    schema: SCHEMA,
    nodes: [node('a', 'api', 'a/x.rs'), node('a/x', 'api', 'a/x.rs'), node('w', 'web', 'w/y.ts'), node('w/y', 'web', 'w/y.ts')],
    edges: [],
  } as unknown as CodeGraph;
  const placement = placeGraph(graph, { systems: 'auto', depth: 1, unit: 1, gap: 1, minSize: 2, layerOf: {}, groupAttribute: null, languageSilos: true, tree: 'cone' });

  it('hangs each project in a block of its own, and each language in a box', () => {
    expect(placement.blocks.map((block) => block.label).sort()).toEqual(['api', 'web']);
    expect(placement.languageBoxes.length).toBeGreaterThan(0);
  });

  it('places every node', () => {
    for (const id of ['a', 'a/x', 'w', 'w/y']) expect(placement.positionOf(id)).toBeDefined();
  });
});

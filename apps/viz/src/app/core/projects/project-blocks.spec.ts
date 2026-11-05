import { describe, expect, it } from 'vitest';

import { type CodeGraph, type CodeNode, SCHEMA } from '../graph/code-graph';
import { arrangeBlocks, layerProjects, projectUses, projectsOfNodes } from './project-blocks';

const node = (id: string, project?: string, file?: string): CodeNode => ({
  id,
  kind: 'function',
  name: id,
  ...(project === undefined ? {} : { attrs: { project } }),
  ...(file === undefined ? {} : { loc: { file, line: 1 } }),
});
const use = (source: string, target: string, count = 1) => ({ source, target, kind: 'calls' as const, count });
const key = (from: string, to: string) => `${from}\u0000${to}`;

describe('layers of projects', () => {
  it('puts what nobody uses on top and each project below everything that uses it', () => {
    const uses = new Map([[key('web', 'api'), 4], [key('api', 'core'), 2], [key('web', 'core'), 1]]);
    const layers = layerProjects(['api', 'core', 'web'], uses);
    expect(layers.get('web')).toBe(0);
    expect(layers.get('api')).toBe(1);
    expect(layers.get('core')).toBe(2);
  });

  it('lets the stronger direction decide between two projects that use each other', () => {
    const layers = layerProjects(['a', 'b'], new Map([[key('a', 'b'), 5], [key('b', 'a'), 1]]));
    expect(layers.get('a')).toBeLessThan(layers.get('b')!);
  });

  it('keeps a cycle on one layer and puts unrelated projects on the first', () => {
    const uses = new Map([[key('a', 'b'), 3], [key('b', 'c'), 3], [key('c', 'a'), 3]]);
    const layers = layerProjects(['a', 'b', 'c', 'alone'], uses);
    expect(new Set([layers.get('a'), layers.get('b'), layers.get('c')]).size).toBe(1);
    expect(layers.get('alone')).toBe(0);
  });
});

describe('arrangement of the blocks', () => {
  it('stands the layers in rows, the users above what they use, each row centred', () => {
    const sizes = [{ id: 'web', width: 10, height: 4 }, { id: 'api', width: 6, height: 6 }, { id: 'db', width: 8, height: 2 }, { id: 'cli', width: 4, height: 4 }];
    const uses = new Map([[key('web', 'api'), 3], [key('cli', 'api'), 1], [key('api', 'db'), 2]]);
    const { layers, centers } = arrangeBlocks(sizes, uses, 2);

    expect([layers.get('web'), layers.get('cli'), layers.get('api'), layers.get('db')]).toEqual([0, 0, 1, 2]);
    expect(centers.get('web')!.y).toBe(centers.get('cli')!.y);
    expect(centers.get('web')!.y).toBeGreaterThan(centers.get('api')!.y);
    expect(centers.get('api')!.y).toBeGreaterThan(centers.get('db')!.y);
    expect(centers.get('api')!.x).toBeCloseTo(0);
  });
});

describe('projects of the nodes', () => {
  const graph: CodeGraph = {
    schema: SCHEMA,
    meta: { name: 't' },
    nodes: [node('a1', 'api', 'api/a.rs'), node('a2', 'api', 'api/b.rs'), node('w1', 'web', 'web/x.ts'), node('dir'), node('lib'), node('nowhere')],
    edges: [
      { source: 'dir', target: 'w1', kind: 'contains' },
      { source: 'a1', target: 'lib', kind: 'calls' },
      { source: 'a2', target: 'lib', kind: 'calls' },
      { source: 'w1', target: 'a1', kind: 'calls', count: 3 },
    ],
  };

  it('gives a node without project the one most of its neighbours have, else the biggest', () => {
    const of = projectsOfNodes(graph);
    expect(of.get('dir')).toBe('web');
    expect(of.get('lib')).toBe('api');
    expect(of.get('nowhere')).toBe('api');
  });

  it('counts only the uses that cross projects', () => {
    expect(projectUses(graph, projectsOfNodes(graph))).toEqual(new Map([[key('web', 'api'), 3]]));
  });

  it('is empty when there is a single project', () => {
    expect(projectsOfNodes({ ...graph, nodes: graph.nodes.filter((n) => n.attrs?.['project'] !== 'web') }).size).toBe(0);
  });
});

import { describe, expect, it } from 'vitest';

import { type CodeGraph, type CodeNode, SCHEMA } from '../graph/code-graph';
import { packSilos } from './silo-arrange';
import { arrangeBlocks, blockLabel, captionPieces, layerProjects, layoutCaption, projectUses, projectsOfNodes, blocksOfFolders, vaultLayerCaption } from './project-blocks';
import { CAPTION_PAD, LINE_SPACING, MIN_LINE_RADII } from './project-captions';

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

describe('captionPieces', () => {
  it('puts the name and the size on one line', () => {
    expect(captionPieces('code-parser', 12)).toEqual(['code-parser - (12)']);
  });
});

describe('blockLabel', () => {
  it('keeps the name of the project, without its folders nor its language', () => {
    expect(blockLabel('apps/code-parser')).toBe('code-parser');
    expect(blockLabel('apps/server · Python')).toBe('server');
  });
});

describe('layoutCaption', () => {
  const pieces = ['apps/', 'a-', 'very-', 'long-', 'project-', 'name', ' · Rust', ' · 40 nodes'];

  it('keeps one line for a short name over a wide rendering', () => {
    const layout = layoutCaption(captionPieces('api', 5), { width: 400, height: 100 }, 1);
    expect(layout.lines).toEqual(['api - (5)']);
    expect(layout.width).toBe(400);
  });

  it('breaks a long name on a tiny rendering, between the parts of the name, to get nearer to a square', () => {
    const layout = layoutCaption(pieces, { width: 10, height: 10 }, 1);
    expect(layout.lines.length).toBeGreaterThan(1);
    expect(layout.lines.length).toBeLessThanOrEqual(3);
    expect(layout.lines.join(' ')).toContain('project-');
    const oneLine = (pieces.join('').length * 0.6 + 1.2) * layout.lineHeight;
    expect(layout.width).toBeLessThan(oneLine);
  });

  it('is never narrower than the rendering, and holds the caption in a band of its own', () => {
    const layout = layoutCaption(pieces, { width: 50, height: 5 }, 1);
    expect(layout.width).toBeGreaterThanOrEqual(50);
    expect(layout.band).toBeGreaterThan(layout.lineHeight * layout.lines.length);
  });
});

describe('vaultLayerCaption', () => {
  it('takes the same height whatever the name, the count or the room the cards need', () => {
    const short = vaultLayerCaption('Raw Vault', 2, { width: 30, height: 20 }, 1);
    const long = vaultLayerCaption('Information Mart', 143, { width: 500, height: 400 }, 1);
    expect(short.lines).toEqual(['Raw Vault (2)']);
    expect(long.lines).toEqual(['Information Mart (143)']);
    expect(short.lineHeight).toBe(long.lineHeight);
    expect(short.band).toBe(long.band);
    expect(short.band).toBeCloseTo((LINE_SPACING + CAPTION_PAD) * MIN_LINE_RADII, 6);
    expect(short.width).toBeGreaterThanOrEqual(30);
    expect(long.width).toBeGreaterThanOrEqual(500);
  });
});

describe('arrangeBlocks wrapping', () => {
  it('wraps a layer of many blocks so that the drawing is not a long strip', () => {
    const sizes = Array.from({ length: 12 }, (_, index) => ({ id: `p${index}`, width: 10, height: 10 }));
    const { centers } = arrangeBlocks(sizes, new Map(), 2);
    const xs = [...centers.values()].map((at) => at.x);
    const ys = new Set([...centers.values()].map((at) => at.y));
    expect(ys.size).toBeGreaterThan(1);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(12 * 10);
  });
});


describe('packSilos', () => {
  const sizes = ['a', 'b', 'c', 'd'].map((id) => ({ id, width: 10, height: 10 }));
  const uses = new Map([['a\u0000c', 5], ['b\u0000d', 5], ['a\u0000b', 1]]);
  const language = new Map([['a', 'Rust'], ['b', 'Rust'], ['c', 'TypeScript'], ['d', 'TypeScript']]);
  const silo = (id: string) => {
    const group = sizes.filter((size) => language.get(size.id) === id);
    const inside = new Map([...uses].filter(([key]) => key.split('\u0000').every((block) => group.some((size) => size.id === block))));
    return { id, sizes: group, arrangement: arrangeBlocks(group, inside, 2, undefined, 1) };
  };
  const { arrangement, boxes } = packSilos([silo('Rust'), silo('TypeScript')], (_, content) => ({ width: content.width, height: content.height + 4 }), uses, 2);

  it('keeps the blocks of a language inside its box', () => {
    for (const [id, name] of language) {
      const at = arrangement.centers.get(id)!;
      const box = boxes.get(name)!;
      expect(Math.abs(at.x - box.center.x) + 5).toBeLessThanOrEqual(box.width / 2);
      expect(Math.abs(at.y - box.center.y) + 5).toBeLessThanOrEqual(box.height / 2);
    }
  });

  it('keeps the boxes apart', () => {
    const [one, other] = [boxes.get('Rust')!, boxes.get('TypeScript')!];
    const apart = Math.abs(one.center.x - other.center.x) >= (one.width + other.width) / 2 || Math.abs(one.center.y - other.center.y) >= (one.height + other.height) / 2;
    expect(apart).toBe(true);
  });

  it('layers only from the links inside a language', () => {
    expect(arrangement.layers.get('c')).toBe(0);
    expect(arrangement.layers.get('d')).toBe(0);
  });
});

describe('arrangeBlocks with idle projects', () => {
  const sizes = ['a', 'b', 'x', 'y', 'z'].map((id) => ({ id, width: 10, height: 10 }));
  const uses = new Map([['a\u0000b', 3]]);
  const languages = new Map([['x', 'Rust'], ['y', 'TypeScript'], ['z', 'Rust']]);
  const idle = new Set(['x', 'y', 'z']);
  const { centers } = arrangeBlocks(sizes, uses, 2, { idle, languages });
  const alone = arrangeBlocks(sizes.slice(0, 2), uses, 2).centers;

  it('leaves the arrangement of the other projects as it would be without them', () => {
    expect(centers.get('a')).toEqual(alone.get('a'));
    expect(centers.get('b')).toEqual(alone.get('b'));
  });

  it('lists them under the others', () => {
    const lowest = Math.min(centers.get('a')!.y, centers.get('b')!.y) - 5;
    for (const id of idle) expect(centers.get(id)!.y + 5).toBeLessThanOrEqual(lowest);
  });

  it('puts a language on a row of its own', () => {
    expect(centers.get('x')!.y).toBe(centers.get('z')!.y);
    expect(centers.get('y')!.y).not.toBe(centers.get('x')!.y);
  });
});

describe('blocksOfFolders', () => {
  it('gives a folder the block of what it holds, null when that is several', () => {
    const blocks = blocksOfFolders(new Map([['apps.viz.src::main', 'viz'], ['apps.viz.src::app', 'viz'], ['apps.parser::lib', 'parser']]));

    expect(blocks.get('apps.viz.src')).toBe('viz');
    expect(blocks.get('apps.viz')).toBe('viz');
    expect(blocks.get('apps.parser')).toBe('parser');
    expect(blocks.get('apps')).toBeNull();
  });
});

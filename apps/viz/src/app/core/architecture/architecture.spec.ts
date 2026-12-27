import { describe, expect, it } from 'vitest';

import type { CodeGraph, CodeNode } from '../../graph/model/code-graph';
import { architectureOf, initiallyOpen, sourcesOf } from './architecture';

const file = (path: string): CodeNode => ({ id: path, kind: 'module', loc: { file: path, line: 1 } });
const graph = (paths: string[], imports: [string, string][]): CodeGraph => ({
  schema: 'code-graph/3',
  meta: { name: 'p' },
  nodes: [...paths.map(file), { id: 'serde', kind: 'module', origin: 'external' }],
  edges: imports.map(([source, target]) => ({ source, target, kind: 'imports' as const })),
});

const paths = ['app/src/ui/view.ts', 'app/src/ui/menu.ts', 'app/src/core/model.ts', 'app/src/core/util.ts'];
const boxOf = (result: ReturnType<typeof architectureOf>, id: string) => result.boxes.find((box) => box.id === id)!;

describe('the architecture of a code base', () => {
  it('adds up the imports of the files into one arrow between their folders', () => {
    const sources = sourcesOf(graph(paths, [[paths[0], paths[2]], [paths[1], paths[3]], [paths[0], paths[1]], [paths[0], 'serde']]));
    const result = architectureOf(sources, new Set());

    expect(result.boxes.map((box) => box.id).sort()).toEqual(['app/src/core', 'app/src/ui']);
    expect(result.arrows).toHaveLength(1);
    expect(result.arrows[0]).toMatchObject({ from: 'app/src/ui', to: 'app/src/core', cycle: false });
    expect(result.arrows[0].imports).toHaveLength(2);
    expect(boxOf(result, 'app/src/ui').y).toBeLessThan(boxOf(result, 'app/src/core').y);
  });

  it('shows the files of an opened folder inside it', () => {
    const sources = sourcesOf(graph(paths, [[paths[0], paths[2]]]));
    const result = architectureOf(sources, new Set(['app/src/ui']));
    const folder = boxOf(result, 'app/src/ui');
    const view = boxOf(result, 'app/src/ui/view.ts');

    expect(folder.open).toBe(true);
    expect(view.x).toBeGreaterThan(folder.x);
    expect(view.y).toBeGreaterThan(folder.y);
    expect(view.x + view.width).toBeLessThan(folder.x + folder.width);
    expect(result.arrows).toMatchObject([{ from: 'app/src/ui/view.ts', to: 'app/src/core' }]);
  });

  it('marks what goes against the layers in a cycle', () => {
    const sources = sourcesOf(graph(paths, [[paths[0], paths[2]], [paths[1], paths[3]], [paths[2], paths[1]]]));
    const cycles = architectureOf(sources, new Set()).arrows.filter((arrow) => arrow.cycle);

    expect(cycles.map((arrow) => arrow.from)).toEqual(['app/src/core']);
  });

  it('draws the file of a Rust module inside its folder', () => {
    const sources = sourcesOf(graph(['src/graph.rs', 'src/graph/vault.rs'], [['src/graph.rs', 'src/graph/vault.rs']]));

    expect(sources.files).toEqual(['src/graph/graph.rs', 'src/graph/vault.rs']);
    expect(sources.imports).toEqual([['src/graph/graph.rs', 'src/graph/vault.rs']]);
  });

  it('leaves the tests out, and opens folders until there is something to see', () => {
    const sources = sourcesOf(graph(paths, [[paths[0], paths[2]]]), new Set([paths[3]]));

    expect(sources.files).not.toContain(paths[3]);
    expect([...initiallyOpen(sources.files)].sort()).toEqual(['app/src/core', 'app/src/ui']);
  });
});

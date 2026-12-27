import { describe, expect, it } from 'vitest';

import type { ProjectBlock } from '../../clusters/operations/project-block';
import type { CodeEdge } from '../../../graph/model/code-graph';
import { arrangeBoxes, pushApart } from './arrange-boxes';

const block = (id: string, x: number, y: number, size = 10): ProjectBlock =>
  ({ id, label: id, languages: [], layer: 0, center: { x, y, z: 0 }, width: size, height: size, caption: { lines: [id], lineHeight: 1, band: 1, width: size }, depth: 0, nodeCount: 1 }) as ProjectBlock;
const reference = (source: string, target: string): CodeEdge => ({ source, target, kind: 'references' });

/** One card per box, in its middle, named after it. */
const arrange = (blocks: ProjectBlock[], edges: CodeEdge[]) => {
  const at = new Map(blocks.map((box) => [box.id, box.center] as const));
  return arrangeBoxes(blocks, edges, (id) => at.get(id), (id) => id, 2);
};
const centerOf = (blocks: readonly ProjectBlock[], id: string) => blocks.find((box) => box.id === id)!.center;
const cross = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }, s: { x: number; y: number }): boolean => {
  const side = (a: typeof p, b: typeof p, c: typeof p) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  return side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0;
};
const overlapping = (blocks: readonly ProjectBlock[], gap: number): boolean =>
  blocks.some((a, i) => blocks.slice(i + 1).some((b) => Math.abs(a.center.x - b.center.x) < (a.width + b.width) / 2 + gap - 1e-6 && Math.abs(a.center.y - b.center.y) < (a.height + b.height) / 2 + gap - 1e-6));

describe('arrangeBoxes', () => {
  it('moves the boxes so that the links between them cross no more', () => {
    // a over c, b over d: a is linked to d and b to c, across each other
    const blocks = [block('a', 0, 0), block('b', 20, 0), block('c', 0, -20), block('d', 20, -20)];
    const edges = [reference('a', 'd'), reference('b', 'c')];
    const before = cross(centerOf(blocks, 'a'), centerOf(blocks, 'd'), centerOf(blocks, 'b'), centerOf(blocks, 'c'));
    const moved = arrange(blocks, edges);
    expect(before).toBe(true);
    expect(cross(centerOf(moved, 'a'), centerOf(moved, 'd'), centerOf(moved, 'b'), centerOf(moved, 'c'))).toBe(false);
    expect(overlapping(moved, 2)).toBe(false);
  });

  it('brings linked boxes together rather than leave a box between them', () => {
    // a and c are linked, b stands between them
    const blocks = [block('a', 0, 0), block('b', 20, 0), block('c', 40, 0)];
    const moved = arrange(blocks, [reference('a', 'c')]);
    const [a, b, c] = ['a', 'b', 'c'].map((id) => centerOf(moved, id));
    const length = Math.hypot(c.x - a.x, c.y - a.y);
    expect(length).toBeLessThan(40);
    // the link no longer goes through b
    const through = Math.abs(b.y - a.y) < 5 && Math.abs(b.y - c.y) < 5 && (b.x - a.x) * (b.x - c.x) < 0;
    expect(through).toBe(false);
    expect(overlapping(moved, 2)).toBe(false);
  });

  it('leaves boxes with no link between them where they are', () => {
    const blocks = [block('a', 0, 0), block('b', 20, 0)];
    expect(arrange(blocks, []).map((box) => box.center)).toEqual(blocks.map((box) => box.center));
  });
});

describe('pushApart', () => {
  it('pushes apart overlapping boxes along the axis they overlap the least on', () => {
    const boxes = [{ id: 'a', x: 0, y: 0, width: 10, height: 10 }, { id: 'b', x: 8, y: 1, width: 10, height: 10 }];
    pushApart(boxes, 2);
    expect(boxes[1].x - boxes[0].x).toBeCloseTo(12);
    expect(boxes[1].y - boxes[0].y).toBeCloseTo(1);
  });
});

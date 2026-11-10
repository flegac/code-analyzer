/** Where the project blocks stand: in layers, side by side. */

import { Point } from '../cluster/cluster-bounds';
import { addShelf } from './project-shelf';

/** The room a block takes, before it is placed. */
export interface BlockSize {
  id: string;
  width: number;
  height: number;
}

export interface BlockArrangement {
  layers: ReadonlyMap<string, number>;
  /** Where the middle of each block goes. */
  centers: ReadonlyMap<string, Point>;
  /** How far a block may move vertically without leaving the height of its row. */
  slack: ReadonlyMap<string, number>;
}

export const SWEEPS = 6;

/** The width of the whole drawing, as a multiple of its height, that wrapping the layers aims at. */
export const TARGET_ASPECT = 1.6;

/** Strongly connected components of a small directed graph (Tarjan). */
export function components(ids: readonly string[], successors: ReadonlyMap<string, readonly string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const found: string[][] = [];
  let counter = 0;
  const visit = (id: string): void => {
    index.set(id, counter);
    low.set(id, counter);
    counter++;
    stack.push(id);
    onStack.add(id);
    for (const next of successors.get(id) ?? []) {
      if (!index.has(next)) {
        visit(next);
        low.set(id, Math.min(low.get(id)!, low.get(next)!));
      } else if (onStack.has(next)) {
        low.set(id, Math.min(low.get(id)!, index.get(next)!));
      }
    }
    if (low.get(id) === index.get(id)) {
      const part: string[] = [];
      let top: string;
      do {
        top = stack.pop()!;
        onStack.delete(top);
        part.push(top);
      } while (top !== id);
      found.push(part);
    }
  };
  for (const id of ids) if (!index.has(id)) visit(id);
  return found;
}

/**
 * The layer of every project, worked out from what uses what alone: a project nobody uses is on the first layer, and
 * each one stands below everything that uses it. Of two projects that use each other, the one that is used less follows
 * the other; whatever cycle remains is kept on one layer. A project no one is related to goes on the first layer.
 */
export function layerProjects(ids: readonly string[], uses: ReadonlyMap<string, number>): Map<string, number> {
  const weight = (from: string, to: string): number => uses.get(`${from}\u0000${to}`) ?? 0;
  const successors = new Map<string, string[]>();
  for (const from of ids) {
    for (const to of ids) {
      if (from === to) continue;
      const forward = weight(from, to);
      if (forward > 0 && forward >= weight(to, from)) successors.set(from, [...(successors.get(from) ?? []), to]);
    }
  }

  const parts = components(ids, successors);
  const partOf = new Map<string, number>();
  parts.forEach((part, index) => part.forEach((id) => partOf.set(id, index)));
  const below = new Map<number, Set<number>>();
  parts.forEach((_, index) => below.set(index, new Set()));
  for (const [from, list] of successors) {
    for (const to of list) if (partOf.get(from) !== partOf.get(to)) below.get(partOf.get(from)!)!.add(partOf.get(to)!);
  }

  // longest path from the parts nobody uses: Kahn's order over the condensed graph
  const incoming = new Map<number, number>(parts.map((_, index) => [index, 0]));
  for (const targets of below.values()) for (const target of targets) incoming.set(target, (incoming.get(target) ?? 0) + 1);
  const layer = new Map<number, number>(parts.map((_, index) => [index, 0]));
  const queue = [...incoming].filter(([, count]) => count === 0).map(([part]) => part);
  while (queue.length > 0) {
    const part = queue.shift()!;
    for (const target of below.get(part)!) {
      layer.set(target, Math.max(layer.get(target)!, layer.get(part)! + 1));
      incoming.set(target, incoming.get(target)! - 1);
      if (incoming.get(target) === 0) queue.push(target);
    }
  }
  return new Map(ids.map((id) => [id, layer.get(partOf.get(id)!) ?? 0] as const));
}

/**
 * Lays the blocks out as the layers of an architecture drawing: one row per layer, the layer that uses the others on
 * top, each row centred, the blocks of a row ordered so that the links between rows cross as little as possible.
 */
function arrangeLayers(sizes: readonly BlockSize[], uses: ReadonlyMap<string, number>, gap: number): BlockArrangement {
  const ids = sizes.map((block) => block.id);
  const layers = layerProjects(ids, uses);
  const rowCount = Math.max(0, ...layers.values()) + 1;
  const rows: string[][] = Array.from({ length: rowCount }, () => []);
  for (const block of [...sizes].sort((a, b) => b.width * b.height - a.width * a.height || a.id.localeCompare(b.id))) rows[layers.get(block.id)!].push(block.id);

  const related = new Map<string, Map<string, number>>();
  for (const [key, value] of uses) {
    const [from, to] = key.split('\u0000');
    for (const [a, b] of [[from, to], [to, from]]) {
      const list = related.get(a) ?? new Map<string, number>();
      list.set(b, (list.get(b) ?? 0) + value);
      related.set(a, list);
    }
  }
  const order = new Map<string, number>();
  const indexRows = (): void => rows.forEach((row) => row.forEach((id, index) => order.set(id, index / Math.max(1, row.length - 1))));
  indexRows();
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    const down = sweep % 2 === 0;
    const sequence = down ? rows.map((_, index) => index) : rows.map((_, index) => rows.length - 1 - index);
    for (const row of sequence) {
      const centre = (id: string): number => {
        let total = 0;
        let sum = 0;
        for (const [other, weight] of related.get(id) ?? []) {
          const otherLayer = layers.get(other)!;
          if (otherLayer === row || (down ? otherLayer > row : otherLayer < row)) continue;
          total += weight;
          sum += weight * (order.get(other) ?? 0.5);
        }
        return total === 0 ? (order.get(id) ?? 0.5) : sum / total;
      };
      rows[row].sort((a, b) => centre(a) - centre(b) || a.localeCompare(b));
      indexRows();
    }
  }

  const size = new Map(sizes.map((block) => [block.id, block] as const));
  // a layer with many blocks is wrapped into several lines, so that the drawing stays about as wide as it is high
  const area = sizes.reduce((sum, block) => sum + (block.width + gap) * (block.height + gap), 0);
  const limit = Math.max(...sizes.map((block) => block.width), Math.sqrt(area * TARGET_ASPECT));
  const lines = rows.flatMap((row) => {
    const wrapped: string[][] = [];
    let width = 0;
    for (const id of row) {
      const next = size.get(id)!.width;
      if (wrapped.length === 0 || width + gap + next > limit) {
        wrapped.push([id]);
        width = next;
      } else {
        wrapped[wrapped.length - 1].push(id);
        width += gap + next;
      }
    }
    return wrapped;
  });
  const heights = lines.map((line) => Math.max(0, ...line.map((id) => size.get(id)!.height)));
  const total = heights.reduce((sum, height) => sum + height, 0) + gap * Math.max(0, lines.length - 1);
  const centers = new Map<string, Point>();
  const slack = new Map<string, number>();
  let top = total / 2;
  lines.forEach((line, index) => {
    const span = line.reduce((sum, id) => sum + size.get(id)!.width, 0) + gap * Math.max(0, line.length - 1);
    let left = -span / 2;
    for (const id of line) {
      const { width } = size.get(id)!;
      centers.set(id, { x: left + width / 2, y: top - heights[index] / 2, z: 0 });
      slack.set(id, (heights[index] - size.get(id)!.height) / 2);
      left += width + gap;
    }
    top -= heights[index] + gap;
  });
  return { layers, centers, slack };
}

/** The blocks in layers, the idle ones (when there are some) listed by language under the others. */
function arrangeWithShelf(
  sizes: readonly BlockSize[],
  uses: ReadonlyMap<string, number>,
  gap: number,
  shelf?: { idle: ReadonlySet<string>; languages: ReadonlyMap<string, string> },
): BlockArrangement {
  const idle = sizes.filter((block) => shelf?.idle.has(block.id));
  if (!shelf || idle.length === 0) return arrangeLayers(sizes, uses, gap);
  const busy = sizes.filter((block) => !shelf.idle.has(block.id));
  return addShelf(arrangeLayers(busy, uses, gap), busy, idle, shelf.languages, gap);
}

/** The room kept between two silos, as a multiple of the gap between blocks. */
export const SILO_GAP = 3;

/**
 * Arranges the blocks; with `silos` (the group of each block, a language for instance) every group is arranged on its own,
 * from the links inside it, and the groups stand side by side: links between groups do not bring their blocks together.
 * The `idle` blocks (projects with nothing to show) are listed by language under the others, out of the way of their links.
 */
export function arrangeBlocks(
  sizes: readonly BlockSize[],
  uses: ReadonlyMap<string, number>,
  gap: number,
  silos?: ReadonlyMap<string, string>,
  shelf?: { idle: ReadonlySet<string>; languages: ReadonlyMap<string, string> },
): BlockArrangement {
  const groups = new Map<string, BlockSize[]>();
  for (const block of sizes) groups.set(silos?.get(block.id) ?? '', [...(groups.get(silos?.get(block.id) ?? '') ?? []), block]);
  if (groups.size < 2) return arrangeWithShelf(sizes, uses, gap, shelf);

  const layers = new Map<string, number>();
  const centers = new Map<string, Point>();
  const slack = new Map<string, number>();
  const ordered = [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const placed = ordered.map(([, blocks]) => {
    const ids = new Set(blocks.map((block) => block.id));
    const inside = new Map([...uses].filter(([key]) => key.split('\u0000').every((id) => ids.has(id))));
    const arrangement = arrangeWithShelf(blocks, inside, gap, shelf);
    const edges = blocks.map((block) => ({ left: arrangement.centers.get(block.id)!.x - block.width / 2, right: arrangement.centers.get(block.id)!.x + block.width / 2 }));
    return { arrangement, left: Math.min(...edges.map((e) => e.left)), right: Math.max(...edges.map((e) => e.right)) };
  });
  const total = placed.reduce((sum, part) => sum + part.right - part.left, 0) + SILO_GAP * gap * (placed.length - 1);
  let cursor = -total / 2;
  for (const { arrangement, left, right } of placed) {
    const shift = cursor - left;
    for (const [id, at] of arrangement.centers) centers.set(id, { ...at, x: at.x + shift });
    for (const [id, value] of arrangement.layers) layers.set(id, value);
    for (const [id, value] of arrangement.slack) slack.set(id, value);
    cursor += right - left + SILO_GAP * gap;
  }
  return { layers, centers, slack };
}

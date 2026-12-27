/** Lines of blocks, one under the other, folded into side-by-side columns when the stack is much taller than wide. */

import type { Point } from '../operations/cluster-bounds';
import type { BlockSize } from './project-arrange';

/** A stack is folded only when it is narrower than this share of the wanted aspect. */
export const FOLD_THRESHOLD = 0.5;

interface Line {
  ids: readonly string[];
  width: number;
  height: number;
}

interface Placed {
  centers: Map<string, Point>;
  slack: Map<string, number>;
}

const stackHeight = (lines: readonly Line[], gap: number): number => lines.reduce((sum, line) => sum + line.height, 0) + gap * Math.max(0, lines.length - 1);

const columnWidth = (lines: readonly Line[]): number => Math.max(...lines.map((line) => line.width));

/** Cuts the lines, in order, into `count` columns of about the same height. */
function split(lines: readonly Line[], count: number, gap: number): Line[][] {
  const columns: Line[][] = [];
  let rest = lines;
  for (let left = count; left > 0; left--) {
    const target = (stackHeight(rest, gap) + gap) / left;
    let take = 0;
    let height = 0;
    while (take < rest.length - (left - 1) && (take === 0 || height + rest[take].height / 2 <= target)) {
      height += rest[take].height + gap;
      take++;
    }
    columns.push(rest.slice(0, take));
    rest = rest.slice(take);
  }
  return columns;
}

const spread = (columns: readonly (readonly Line[])[], gap: number): { width: number; height: number } => ({
  width: columns.reduce((sum, column) => sum + columnWidth(column), 0) + gap * (columns.length - 1),
  height: Math.max(...columns.map((column) => stackHeight(column, gap))),
});

/** The columns whose drawing is nearest the wanted aspect: one when the stack is not clearly too tall. */
function fold(lines: readonly Line[], gap: number, aspect: number): Line[][] {
  const single = [[...lines]];
  const { width, height } = spread(single, gap);
  if (lines.length < 2 || width / height >= aspect * FOLD_THRESHOLD) return single;
  const distance = (columns: readonly (readonly Line[])[]): number => {
    const reached = spread(columns, gap);
    return Math.abs(Math.log(reached.width / reached.height / aspect));
  };
  let best = single;
  for (let count = 2; count <= lines.length; count++) {
    const candidate = split(lines, count, gap);
    if (distance(candidate) < distance(best)) best = candidate;
  }
  return best;
}

/**
 * Stacks the lines from the top, each centred in its column; the layers keep their order, so what a column ends with
 * is used by what the next one starts with.
 */
export function placeLines(rows: readonly (readonly string[])[], sizes: ReadonlyMap<string, BlockSize>, gap: number, aspect: number): Placed {
  const lines: Line[] = rows.map((ids) => ({
    ids,
    width: ids.reduce((sum, id) => sum + sizes.get(id)!.width, 0) + gap * Math.max(0, ids.length - 1),
    height: Math.max(0, ...ids.map((id) => sizes.get(id)!.height)),
  }));
  const centers = new Map<string, Point>();
  const slack = new Map<string, number>();
  if (lines.length === 0) return { centers, slack };

  const columns = fold(lines, gap, aspect);
  const { width, height } = spread(columns, gap);
  let edge = -width / 2;
  for (const column of columns) {
    const room = columnWidth(column);
    let top = height / 2;
    for (const line of column) {
      let left = edge + room / 2 - line.width / 2;
      for (const id of line.ids) {
        const block = sizes.get(id)!;
        centers.set(id, { x: left + block.width / 2, y: top - line.height / 2, z: 0 });
        slack.set(id, (line.height - block.height) / 2);
        left += block.width + gap;
      }
      top -= line.height + gap;
    }
    edge += room + gap;
  }
  return { centers, slack };
}

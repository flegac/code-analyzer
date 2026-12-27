/** The blocks of projects with nothing to show, set apart: listed by language below the others, out of the way of their links. */

import { Point } from '../operations/cluster-bounds';
import type { BlockArrangement, BlockSize } from './project-arrange';

/** The room between the drawing and its shelf, as a multiple of the gap between blocks. */
export const SHELF_GAP = 3;

interface Extent {
  left: number;
  right: number;
  bottom: number;
}

const extentOf = (sizes: readonly BlockSize[], centers: ReadonlyMap<string, Point>): Extent => {
  const edges = sizes.map((size) => ({ left: centers.get(size.id)!.x - size.width / 2, right: centers.get(size.id)!.x + size.width / 2, bottom: centers.get(size.id)!.y - size.height / 2 }));
  return { left: Math.min(...edges.map((e) => e.left)), right: Math.max(...edges.map((e) => e.right)), bottom: Math.min(...edges.map((e) => e.bottom)) };
};

/** Rows of blocks, each language starting a row of its own (wrapped when it is wider than `limit`). */
function shelfRows(blocks: readonly BlockSize[], languages: ReadonlyMap<string, string>, limit: number, gap: number): BlockSize[][] {
  const byLanguage = new Map<string, BlockSize[]>();
  for (const block of blocks) byLanguage.set(languages.get(block.id) ?? '', [...(byLanguage.get(languages.get(block.id) ?? '') ?? []), block]);
  const rows: BlockSize[][] = [];
  for (const [, group] of [...byLanguage].sort((a, b) => a[0].localeCompare(b[0]))) {
    let width = 0;
    for (const block of [...group].sort((a, b) => a.id.localeCompare(b.id))) {
      if (rows.length === 0 || width === 0 || width + gap + block.width > limit) {
        rows.push([block]);
        width = block.width;
      } else {
        rows[rows.length - 1].push(block);
        width += gap + block.width;
      }
    }
  }
  return rows;
}

/**
 * Places the idle blocks under the arrangement of the others. A block of a language never shares a row with another
 * language, and the rows are as wide as the drawing above them.
 */
export function addShelf(main: BlockArrangement, mainSizes: readonly BlockSize[], idle: readonly BlockSize[], languages: ReadonlyMap<string, string>, gap: number, aspect = 1.6): BlockArrangement {
  const extent = mainSizes.length > 0 ? extentOf(mainSizes, main.centers) : { left: 0, right: 0, bottom: 0 };
  const limit = Math.max(extent.right - extent.left, ...idle.map((block) => block.width), Math.sqrt(idle.reduce((sum, block) => sum + (block.width + gap) * (block.height + gap), 0) * aspect));
  const middle = (extent.left + extent.right) / 2;
  const centers = new Map(main.centers);
  const layers = new Map(main.layers);
  const slack = new Map(main.slack);
  const firstLayer = Math.max(-1, ...main.layers.values()) + 1;
  let top = extent.bottom - (mainSizes.length > 0 ? SHELF_GAP * gap : 0);
  shelfRows(idle, languages, limit, gap).forEach((row) => {
    const span = row.reduce((sum, block) => sum + block.width, 0) + gap * (row.length - 1);
    const height = Math.max(...row.map((block) => block.height));
    let left = middle - span / 2;
    for (const block of row) {
      centers.set(block.id, { x: left + block.width / 2, y: top - height / 2, z: 0 });
      layers.set(block.id, firstLayer);
      slack.set(block.id, 0);
      left += block.width + gap;
    }
    top -= height + gap;
  });
  return { layers, centers, slack };
}

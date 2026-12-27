/** Silos of blocks: each is arranged on its own, then framed in a box, and the boxes are arranged as blocks. */

import type { Point } from '../operations/point';
import { arrangeLayers } from './project-arrange';
import { type BlockArrangement, type BlockSize } from './block-arrangement';

/** The blocks of one silo with their places inside it, from the middle of its own drawing. */
export interface Silo {
  id: string;
  sizes: readonly BlockSize[];
  arrangement: BlockArrangement;
}

export interface SiloBox {
  center: Point;
  width: number;
  height: number;
}

/** What a silo needs around its blocks: the box is `content` plus a margin, and what `frameOf` adds (a title band). */
export type Frame = (id: string, content: { width: number; height: number }) => { width: number; height: number };

const extentOf = ({ sizes, arrangement }: Silo): { left: number; right: number; bottom: number; top: number } => {
  const edges = sizes.map((block) => {
    const at = arrangement.centers.get(block.id)!;
    return { left: at.x - block.width / 2, right: at.x + block.width / 2, bottom: at.y - block.height / 2, top: at.y + block.height / 2 };
  });
  return { left: Math.min(...edges.map((e) => e.left)), right: Math.max(...edges.map((e) => e.right)), bottom: Math.min(...edges.map((e) => e.bottom)), top: Math.max(...edges.map((e) => e.top)) };
};

/**
 * Sets the silos, drawn as they are, side by side: their sizes (the box of each, whose title goes on top) are worked out
 * first, then the boxes are laid out as blocks from what the silos use of one another. The uses are between blocks.
 */
export function packSilos(
  silos: readonly Silo[],
  frameOf: Frame,
  uses: ReadonlyMap<string, number>,
  gap: number,
  boxGap = gap,
): { arrangement: BlockArrangement; boxes: ReadonlyMap<string, SiloBox> } {
  const placed = silos.map((silo) => {
    const { left, right, bottom, top } = extentOf(silo);
    const frame = frameOf(silo.id, { width: right - left + 2 * gap, height: top - bottom + 2 * gap });
    // the blocks stand at the bottom of the box, the title band above them
    const middle = { x: (left + right) / 2, y: bottom - gap + frame.height / 2, z: 0 };
    return { silo, frame, middle };
  });

  const siloOf = new Map(silos.flatMap((silo) => silo.sizes.map((block) => [block.id, silo.id] as const)));
  const between = new Map<string, number>();
  for (const [key, value] of uses) {
    const [from, to] = key.split('\u0000').map((id) => siloOf.get(id));
    if (from === undefined || to === undefined || from === to) continue;
    between.set(`${from}\u0000${to}`, (between.get(`${from}\u0000${to}`) ?? 0) + value);
  }
  const outer = arrangeLayers(placed.map(({ silo, frame }) => ({ id: silo.id, ...frame })), between, boxGap);

  const layers = new Map<string, number>();
  const centers = new Map<string, Point>();
  const slack = new Map<string, number>();
  const boxes = new Map<string, SiloBox>();
  for (const { silo, frame, middle } of placed) {
    const at = outer.centers.get(silo.id)!;
    boxes.set(silo.id, { center: at, ...frame });
    for (const block of silo.sizes) {
      const local = silo.arrangement.centers.get(block.id)!;
      centers.set(block.id, { x: at.x + local.x - middle.x, y: at.y + local.y - middle.y, z: 0 });
      layers.set(block.id, silo.arrangement.layers.get(block.id) ?? 0);
      slack.set(block.id, silo.arrangement.slack.get(block.id) ?? 0);
    }
  }
  return { arrangement: { layers, centers, slack }, boxes };
}

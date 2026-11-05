import { type LabelBox, separateLabels } from './label-separation';

/** A label to place on the screen, in pixels. */
export interface FitItem {
  id: string;
  /** Where it would be drawn, the middle of it. */
  x: number;
  y: number;
  /** Width over height. */
  aspect: number;
  /** The heavier a label, the less it is moved and shrunk by the others. */
  weight: number;
  /** The height it would have alone. */
  wanted: number;
}

export interface Fitted {
  x: number;
  y: number;
  height: number;
}

export interface FitOptions {
  /** Smallest height a label may be shrunk to: a label that would be smaller is left out. */
  minHeight: number;
  /** How far, in heights of the tallest label, a label may be moved from its place. */
  shiftHeights?: number;
  /** Share of its height a label keeps at each round of shrinking. */
  shrink?: number;
  padding?: number;
}

const MAX_ROUNDS = 6;
const SEPARATION_ROUNDS = 20;

/** The height on the screen of a label that is `world` high in the scene, kept between `min` and `max`: guessed from afar, never huge close up. */
export function clampedHeight(world: number, distance: number, viewHeight: number, screenPx: number, { min, max }: { min: number; max: number }): number {
  return Math.min(max, Math.max(min, (world * screenPx) / (Math.max(distance, 1e-6) * viewHeight)));
}

/**
 * Lays labels out so that they do not overlap: first they are moved apart a little, then the lighter label of each pair
 * that still overlaps is shrunk, round after round, until it is left out for being too small to read. Labels left out
 * are missing from the result. The same input always gives the same result.
 */
export function fitLabels(items: readonly FitItem[], { minHeight, shiftHeights = 3, shrink = 0.8, padding = 2 }: FitOptions): Map<string, Fitted> {
  let live = items.map((item) => ({ ...item, height: item.wanted }));
  const place = (): { boxes: LabelBox[]; at: ReturnType<typeof separateLabels> } => {
    const boxes: LabelBox[] = live.map((item) => ({ id: item.id, x: item.x, y: item.y, width: item.height * item.aspect, height: item.height, weight: item.weight }));
    const tallest = Math.max(0, ...boxes.map((box) => box.height));
    return { boxes, at: separateLabels(boxes, { maxShift: shiftHeights * tallest, padding, iterations: SEPARATION_ROUNDS }) };
  };

  let placed = place();
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const losers = new Set<string>();
    const { boxes, at } = placed;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = at.get(boxes[i].id)!;
        const b = at.get(boxes[j].id)!;
        const across = (boxes[i].width + boxes[j].width) / 2 + padding - Math.abs(a.x - b.x);
        const down = (boxes[i].height + boxes[j].height) / 2 + padding - Math.abs(a.y - b.y);
        if (across > 0 && down > 0) losers.add(boxes[i].weight > boxes[j].weight ? boxes[j].id : boxes[i].id);
      }
    }
    if (losers.size === 0) break;
    live = live.flatMap((item) => {
      if (!losers.has(item.id)) return [item];
      const height = item.height * shrink;
      return height >= minHeight ? [{ ...item, height }] : [];
    });
    placed = place();
  }
  return new Map(live.map((item) => [item.id, { ...placed.at.get(item.id)!, height: item.height }] as const));
}

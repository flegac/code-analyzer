export interface LabelBox {
  id: string;
  /** Middle of the label where it would be drawn, on the screen. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** The heavier a label, the less it is moved by the others. */
  weight: number;
}

export interface SeparationOptions {
  /** Farthest a label may end up from its place. */
  maxShift: number;
  /** Room left between two labels. */
  padding?: number;
  iterations?: number;
}

export interface Placed {
  x: number;
  y: number;
}

/** Share of the way back to its place a label is pulled after every round... */
const HOMING = 0.06;
/** ...during the first rounds only: the last ones just part what still overlaps. */
const HOMING_ROUNDS = 0.6;

/**
 * Moves overlapping labels apart, as little as it takes: each pair that overlaps is pushed along the direction where
 * it overlaps least, the lighter label moving more, and every label is drawn back towards its place (at first), never
 * farther from it than `maxShift`. The same input always gives the same placement.
 */
export function separateLabels(boxes: readonly LabelBox[], { maxShift, padding = 4, iterations = 40 }: SeparationOptions): Map<string, Placed> {
  const places = boxes.map((box) => ({ x: box.x, y: box.y }));

  for (let round = 0; round < iterations; round++) {
    const homing = round < iterations * HOMING_ROUNDS ? HOMING : 0;
    let moved = false;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const overlapX = (boxes[i].width + boxes[j].width) / 2 + padding - Math.abs(places[i].x - places[j].x);
        const overlapY = (boxes[i].height + boxes[j].height) / 2 + padding - Math.abs(places[i].y - places[j].y);
        if (overlapX <= 0 || overlapY <= 0) continue;
        moved = true;

        const total = boxes[i].weight + boxes[j].weight || 1;
        const shareI = boxes[j].weight / total;
        const shareJ = boxes[i].weight / total;
        // labels are wide: parting them vertically costs less room than parting them sideways
        if (overlapY <= overlapX * 1.5) {
          const direction = places[i].y <= places[j].y ? -1 : 1;
          places[i].y += direction * overlapY * shareI;
          places[j].y -= direction * overlapY * shareJ;
        } else {
          const direction = places[i].x <= places[j].x ? -1 : 1;
          places[i].x += direction * overlapX * shareI;
          places[j].x -= direction * overlapX * shareJ;
        }
      }
    }

    boxes.forEach((box, index) => {
      const place = places[index];
      place.x += (box.x - place.x) * homing;
      place.y += (box.y - place.y) * homing;
      const dx = place.x - box.x;
      const dy = place.y - box.y;
      const shift = Math.hypot(dx, dy);
      if (shift > maxShift) {
        place.x = box.x + (dx / shift) * maxShift;
        place.y = box.y + (dy / shift) * maxShift;
      }
    });
    if (!moved && homing === 0) break;
  }
  return new Map(boxes.map((box, index) => [box.id, places[index]]));
}

/** How many pairs of labels still overlap. */
export function overlapping(boxes: readonly LabelBox[], places: ReadonlyMap<string, Placed>, padding = 0): number {
  let count = 0;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = places.get(boxes[i].id)!;
      const b = places.get(boxes[j].id)!;
      const x = (boxes[i].width + boxes[j].width) / 2 + padding - Math.abs(a.x - b.x);
      const y = (boxes[i].height + boxes[j].height) / 2 + padding - Math.abs(a.y - b.y);
      if (x > 0 && y > 0) count += 1;
    }
  }
  return count;
}

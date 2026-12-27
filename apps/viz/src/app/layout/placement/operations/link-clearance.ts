import type { Point } from '../../clusters/operations/cluster-bounds';

/** A rectangle (a project block, a cluster) that may be nudged to let links pass beside it. */
export interface ClearanceBox {
  id: string;
  center: Point;
  width: number;
  height: number;
  /** How far the box may leave its place vertically, e.g. the free height of its row. */
  room?: number;
}

/** A link between two boxes, its ends given from the centre of each box. */
export interface ClearanceLink {
  source: string;
  target: string;
  sourceOffset: Point;
  targetOffset: Point;
}

export interface ClearanceOptions {
  /** Free space kept between a link and the boxes it passes. */
  clearance: number;
  /** Space kept between two boxes. */
  gap: number;
  passes?: number;
}

type Mutable = Omit<ClearanceBox, 'center'> & { center: { x: number; y: number; z: number } };

const EPSILON = 1e-6;
const MAX_PUSHES = 500;

interface Rect {
  left: number;
  right: number;
  bottom: number;
  top: number;
}

/** The part of the segment inside the rectangle (Liang–Barsky), as its bounding box; null when it does not touch it. */
function clip(from: Point, to: Point, rect: Rect): Rect | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [[-dx, from.x - rect.left], [dx, rect.right - from.x], [-dy, from.y - rect.bottom], [dy, rect.top - from.y]] as const) {
    if (p === 0) {
      if (q < 0) return null;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return null;
    }
  }
  const a = { x: from.x + t0 * dx, y: from.y + t0 * dy };
  const b = { x: from.x + t1 * dx, y: from.y + t1 * dy };
  return { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), bottom: Math.min(a.y, b.y), top: Math.max(a.y, b.y) };
}

const rectOf = (box: ClearanceBox, margin: number): Rect => ({
  left: box.center.x - box.width / 2 - margin,
  right: box.center.x + box.width / 2 + margin,
  bottom: box.center.y - box.height / 2 - margin,
  top: box.center.y + box.height / 2 + margin,
});

/**
 * Moves boxes aside so that the links between other boxes do not run across them: each box that a link crosses goes to
 * the nearest side of that link, then the boxes it now overlaps are pushed on. Best effort: the passes stop when
 * nothing crosses any more, or after `passes` rounds. Returns the new centres; the input is not changed.
 */
export function clearLinks(boxes: readonly ClearanceBox[], links: readonly ClearanceLink[], options: ClearanceOptions): Map<string, Point> {
  const moved = new Map(boxes.map((box) => [box.id, { ...box, center: { ...box.center } } as Mutable] as const));
  const home = new Map(boxes.map((box) => [box.id, box.center.y] as const));
  const all = [...moved.values()];

  const push = (start: Mutable, axis: 'x' | 'y', direction: 1 | -1): void => {
    const queue = [start];
    for (let count = 0; queue.length > 0 && count < MAX_PUSHES; count++) {
      const current = queue.shift()!;
      const reach = rectOf(current, options.gap / 2);
      for (const other of all) {
        if (other === current) continue;
        const area = rectOf(other, options.gap / 2);
        if (area.left >= reach.right || area.right <= reach.left || area.bottom >= reach.top || area.top <= reach.bottom) continue;
        if (axis === 'x') other.center.x += direction > 0 ? reach.right - area.left : reach.left - area.right;
        else other.center.y += direction > 0 ? reach.top - area.bottom : reach.bottom - area.top;
        queue.push(other);
      }
    }
  };

  const nudge = (box: Mutable, from: Point, to: Point): boolean => {
    const crossed = clip(from, to, rectOf(box, options.clearance));
    if (!crossed) return false;
    const area = rectOf(box, options.clearance);
    const candidates: { axis: 'x' | 'y'; move: number }[] = [
      { axis: 'x', move: crossed.right - area.left + EPSILON },
      { axis: 'x', move: crossed.left - area.right - EPSILON },
    ];
    const room = box.room ?? 0;
    const y = home.get(box.id)!;
    for (const move of [crossed.top - area.bottom + EPSILON, crossed.bottom - area.top - EPSILON]) {
      if (Math.abs(box.center.y + move - y) <= room) candidates.push({ axis: 'y', move });
    }
    const best = candidates.reduce((a, b) => (Math.abs(b.move) < Math.abs(a.move) ? b : a));
    if (best.axis === 'x') box.center.x += best.move;
    else box.center.y += best.move;
    push(box, best.axis, best.move > 0 ? 1 : -1);
    return true;
  };

  for (let pass = 0; pass < (options.passes ?? 12); pass++) {
    let changed = false;
    for (const link of links) {
      const source = moved.get(link.source);
      const target = moved.get(link.target);
      if (!source || !target || source === target) continue;
      for (const box of all) {
        if (box === source || box === target) continue;
        const from = { x: source.center.x + link.sourceOffset.x, y: source.center.y + link.sourceOffset.y, z: 0 };
        const to = { x: target.center.x + link.targetOffset.x, y: target.center.y + link.targetOffset.y, z: 0 };
        changed = nudge(box, from, to) || changed;
      }
    }
    if (!changed) break;
  }
  return new Map(all.map((box) => [box.id, box.center] as const));
}

import { Heap } from '../../shared/util/heap';

/**
 * The way round: a right-angled path between two cards that crosses no card and no cluster, found on the grid the
 * borders of everything in the way make. Used for the links whose two-bend routes all meet something: it may turn as
 * often as it must, but each turn costs, so it keeps to few.
 */

/** An area the path may not enter, its borders included in its room. */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Where the path leaves or reaches a card: the point on its border, and the way out of the card (±1 on one axis). */
export interface End {
  x: number;
  y: number;
  sx: number;
  sy: number;
}

const DIRECTIONS: readonly [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

const EPS = 1e-6;
const inside = (rect: Rect, x: number, y: number): boolean => x > rect.x0 + EPS && x < rect.x1 - EPS && y > rect.y0 + EPS && y < rect.y1 - EPS;
/** Whether the piece from (`ax`, `ay`) to (`bx`, `by`), along an axis, goes through the inside of the rectangle. */
const cuts = (rect: Rect, ax: number, ay: number, bx: number, by: number): boolean => {
  if (ay === by) return ay > rect.y0 + EPS && ay < rect.y1 - EPS && Math.min(ax, bx) < rect.x1 - EPS && Math.max(ax, bx) > rect.x0 + EPS;
  return ax > rect.x0 + EPS && ax < rect.x1 - EPS && Math.min(ay, by) < rect.y1 - EPS && Math.max(ay, by) > rect.y0 + EPS;
};

/**
 * The corners of the cheapest path from `from` to `to`, `stub` out of each card before it may turn, clear of `rects`;
 * null when there is none, or none with at most `maxTurns` corners. A turn costs `turn`, a unit of length 1.
 */
export function findPath(from: End, to: End, rects: readonly Rect[], stub: number, turn: number, maxTurns: number): { xs: number[]; ys: number[] } | null {
  const [startX, startY] = [from.x + from.sx * stub, from.y + from.sy * stub];
  const [goalX, goalY] = [to.x + to.sx * stub, to.y + to.sy * stub];
  if (rects.some((rect) => inside(rect, startX, startY) || inside(rect, goalX, goalY))) return null;
  // the grid: the lines along the borders of what is in the way, between them, and through the two ends
  const columns = new Set<number>([startX, goalX]);
  const rows = new Set<number>([startY, goalY]);
  for (const rect of rects) {
    columns.add(rect.x0).add(rect.x1);
    rows.add(rect.y0).add(rect.y1);
  }
  const spread = (values: Set<number>): number[] => {
    const sorted = [...values].sort((p, q) => p - q);
    const all = new Set<number>(sorted);
    // a line in the middle of each corridor, where several links can run side by side
    for (let at = 1; at < sorted.length; at++) if (sorted[at] - sorted[at - 1] > 2 * stub) all.add((sorted[at] + sorted[at - 1]) / 2);
    return [...all].sort((p, q) => p - q);
  };
  const [xs, ys] = [spread(columns), spread(rows)];
  const [width, height] = [xs.length, ys.length];
  const at = (value: number, lines: number[]): number => lines.findIndex((line) => Math.abs(line - value) < EPS);
  const [sx, sy, gx, gy] = [at(startX, xs), at(startY, ys), at(goalX, xs), at(goalY, ys)];
  if (sx < 0 || sy < 0 || gx < 0 || gy < 0) return null;

  const free = new Map<number, boolean>();
  const clear = (i: number, j: number, direction: number): boolean => {
    const [di, dj] = DIRECTIONS[direction];
    const key = (i * height + j) * 4 + direction;
    const known = free.get(key);
    if (known !== undefined) return known;
    const ok = !rects.some((rect) => cuts(rect, xs[i], ys[j], xs[i + di], ys[j + dj]));
    free.set(key, ok);
    return ok;
  };

  // a state is a grid point and the way it was reached by (4 = the way out of the first card)
  const stateOf = (i: number, j: number, direction: number): number => (i * height + j) * 5 + direction;
  const best = new Map<number, number>();
  const before = new Map<number, number>();
  const turnsOf = new Map<number, number>();
  const heap = new Heap<{ cost: number; state: number }>((p, q) => p.cost < q.cost);
  const first = DIRECTIONS.findIndex(([dx, dy]) => dx === from.sx && dy === from.sy);
  const begin = stateOf(sx, sy, first < 0 ? 4 : first);
  best.set(begin, 0);
  turnsOf.set(begin, 0);
  heap.push({ cost: 0, state: begin });
  const last = DIRECTIONS.findIndex(([dx, dy]) => dx === -to.sx && dy === -to.sy);
  let goal = -1;
  while (heap.size > 0) {
    const { cost, state } = heap.pop()!;
    if (cost > (best.get(state) ?? Infinity) + EPS) continue;
    const direction = state % 5;
    const cell = (state - direction) / 5;
    const [i, j] = [Math.floor(cell / height), cell % height];
    if (i === gx && j === gy && (direction === last || last < 0)) {
      goal = state;
      break;
    }
    for (let next = 0; next < 4; next++) {
      const [di, dj] = DIRECTIONS[next];
      const [ni, nj] = [i + di, j + dj];
      if (ni < 0 || nj < 0 || ni >= width || nj >= height) continue;
      // no turning back on itself
      if (direction < 4 && DIRECTIONS[direction][0] === -di && DIRECTIONS[direction][1] === -dj) continue;
      if (!clear(i, j, next)) continue;
      const turned = direction < 4 && next !== direction ? 1 : 0;
      const turns = (turnsOf.get(state) ?? 0) + turned;
      if (turns > maxTurns) continue;
      const moved = cost + Math.abs(xs[ni] - xs[i]) + Math.abs(ys[nj] - ys[j]) + turned * turn;
      const target = stateOf(ni, nj, next);
      if (moved < (best.get(target) ?? Infinity) - EPS) {
        best.set(target, moved);
        before.set(target, state);
        turnsOf.set(target, turns);
        heap.push({ cost: moved, state: target });
      }
    }
  }
  if (goal < 0) return null;
  const corners: { x: number; y: number }[] = [];
  for (let state: number | undefined = goal; state !== undefined; state = before.get(state)) {
    const direction = state % 5;
    const cell = (state - direction) / 5;
    corners.push({ x: xs[Math.floor(cell / height)], y: ys[cell % height] });
  }
  corners.reverse();
  // the ends on their borders, the path between; points on a straight run go
  const points = [{ x: from.x, y: from.y }, ...corners, { x: to.x, y: to.y }];
  const kept: { x: number; y: number }[] = [];
  for (const point of points) {
    const previous = kept[kept.length - 1];
    if (previous && Math.abs(previous.x - point.x) < EPS && Math.abs(previous.y - point.y) < EPS) continue;
    while (kept.length >= 2) {
      const [p, q] = [kept[kept.length - 2], kept[kept.length - 1]];
      const straight = Math.abs((q.x - p.x) * (point.y - q.y) - (q.y - p.y) * (point.x - q.x)) < EPS && (q.x - p.x) * (point.x - q.x) + (q.y - p.y) * (point.y - q.y) > 0;
      if (!straight) break;
      kept.pop();
    }
    kept.push(point);
  }
  return { xs: kept.map((point) => point.x), ys: kept.map((point) => point.y) };
}

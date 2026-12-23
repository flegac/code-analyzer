

/** Straight pieces of links on the screen: whether they cross or run together, and a grid to find them. */

/** True when the two pieces cross each other, their ends all apart: touching at an end or lying along each other is not. */
export const piecesCross = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean => {
  const orient = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  return orient(ax, ay, bx, by, cx, cy) * orient(ax, ay, bx, by, dx, dy) < 0 && orient(cx, cy, dx, dy, ax, ay) * orient(cx, cy, dx, dy, bx, by) < 0;
};

/** How far two axis-aligned pieces run together, end to end not counting: how much they read as one stroke. */
export const sharedRun = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number => {
  const flat = Math.abs(ay - by) < 1e-9 && Math.abs(cy - dy) < 1e-9;
  const upright = Math.abs(ax - bx) < 1e-9 && Math.abs(cx - dx) < 1e-9;
  if (flat === upright) return 0;
  const [a0, a1] = flat ? [Math.min(ax, bx), Math.max(ax, bx)] : [Math.min(ay, by), Math.max(ay, by)];
  const [b0, b1] = flat ? [Math.min(cx, dx), Math.max(cx, dx)] : [Math.min(cy, dy), Math.max(cy, dy)];
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
};

/**
 * Whether two axis-aligned pieces run alongside each other, less than `gap` apart across the way they go, over a
 * stretch long enough that their lines would read as one thick stroke rather than two.
 */
export const piecesNear = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number, gap: number): boolean => {
  const flat = Math.abs(ay - by) < 1e-9 && Math.abs(cy - dy) < 1e-9;
  const upright = Math.abs(ax - bx) < 1e-9 && Math.abs(cx - dx) < 1e-9;
  if (!flat && !upright) return false;
  const across = flat ? Math.abs(ay - cy) : Math.abs(ax - cx);
  if (across >= gap) return false;
  const [a0, a1] = flat ? [Math.min(ax, bx), Math.max(ax, bx)] : [Math.min(ay, by), Math.max(ay, by)];
  const [b0, b1] = flat ? [Math.min(cx, dx), Math.max(cx, dx)] : [Math.min(cy, dy), Math.max(cy, dy)];
  return Math.min(a1, b1) - Math.max(a0, b0) > gap;
};

/** The pieces of the links routed, in cells of the screen, to tell quickly which ones a piece may cross. */
export class PieceGrid {
  private readonly cells = new Map<string, number[]>();

  constructor(private readonly cell: number) {}

  private cover(left: number, bottom: number, right: number, top: number, visit: (key: string) => void): void {
    const [x0, x1, y0, y1] = [Math.floor(left / this.cell), Math.floor(right / this.cell), Math.floor(bottom / this.cell), Math.floor(top / this.cell)];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) visit(`${x},${y}`);
  }

  add(index: number, ax: number, ay: number, bx: number, by: number): void {
    this.cover(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), (key) => {
      const cell = this.cells.get(key);
      if (cell) cell.push(index);
      else this.cells.set(key, [index]);
    });
  }

  near(ax: number, ay: number, bx: number, by: number, into: Set<number>): void {
    this.cover(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), (key) => {
      for (const index of this.cells.get(key) ?? []) into.add(index);
    });
  }
}

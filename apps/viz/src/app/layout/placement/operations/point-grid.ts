import type { Point } from '../../clusters/operations/cluster-bounds';

/** Points bucketed by cells as wide as the distance asked about: what is closer is in the 27 cells around. */
export class PointGrid {
  private readonly cells = new Map<number, Point[]>();

  constructor(private readonly cell: number) {}

  add(point: Point): void {
    const key = this.keyOf(Math.floor(point.x / this.cell), Math.floor(point.y / this.cell), Math.floor(point.z / this.cell));
    const bucket = this.cells.get(key);
    if (bucket) bucket.push(point);
    else this.cells.set(key, [point]);
  }

  /** Whether a point is closer to `at` than `distance`, which must not be more than the cell. */
  anyCloser(at: Point, distance: number): boolean {
    const [cx, cy, cz] = [Math.floor(at.x / this.cell), Math.floor(at.y / this.cell), Math.floor(at.z / this.cell)];
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++)
          for (const point of this.cells.get(this.keyOf(cx + i, cy + j, cz + k)) ?? []) {
            if (Math.hypot(at.x - point.x, at.y - point.y, at.z - point.z) < distance) return true;
          }
    return false;
  }

  /** Cells that share a key only share a bucket: the distances are still checked. */
  private keyOf(x: number, y: number, z: number): number {
    return (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) | 0;
  }
}

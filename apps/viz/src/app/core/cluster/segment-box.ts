/** Whether a straight piece crosses a rectangle along the axes: what a link drawn in a plane must keep clear of. */

/** True when the piece from (`ax`, `ay`) to (`bx`, `by`) crosses the box, grown by `margin` (Liang–Barsky). */
export function crossesBox(ax: number, ay: number, bx: number, by: number, box: { x: number; y: number; halfWidth: number; halfHeight: number }, margin: number): boolean {
  const [dx, dy] = [bx - ax, by - ay];
  const sides: [number, number][] = [
    [-dx, ax - (box.x - box.halfWidth - margin)],
    [dx, box.x + box.halfWidth + margin - ax],
    [-dy, ay - (box.y - box.halfHeight - margin)],
    [dy, box.y + box.halfHeight + margin - ay],
  ];
  let [low, high] = [0, 1];
  for (const [p, q] of sides) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) low = Math.max(low, t);
    else high = Math.min(high, t);
    if (low > high) return false;
  }
  return true;
}

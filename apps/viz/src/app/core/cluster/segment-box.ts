/** Whether a straight piece crosses a rectangle along the axes: what a link drawn in a plane must keep clear of. */

/** True when the piece from (`ax`, `ay`) to (`bx`, `by`) crosses the box, grown by `margin` (Liang–Barsky). */
export function crossesBox(ax: number, ay: number, bx: number, by: number, box: { x: number; y: number; halfWidth: number; halfHeight: number }, margin: number): boolean {
  // Liang–Barsky, written out so a check costs no arrays: the router calls this millions of times
  const dx = bx - ax;
  const dy = by - ay;
  clipLow = 0;
  clipHigh = 1;
  return clipSide(-dx, ax - (box.x - box.halfWidth - margin))
    && clipSide(dx, box.x + box.halfWidth + margin - ax)
    && clipSide(-dy, ay - (box.y - box.halfHeight - margin))
    && clipSide(dy, box.y + box.halfHeight + margin - ay);
}

let clipLow = 0;
let clipHigh = 1;

function clipSide(p: number, q: number): boolean {
  if (Math.abs(p) < 1e-12) return q >= 0;
  const t = q / p;
  if (p < 0) clipLow = Math.max(clipLow, t);
  else clipHigh = Math.min(clipHigh, t);
  return clipLow <= clipHigh;
}

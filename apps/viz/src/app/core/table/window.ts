export interface RowWindow {
  /** First and last (excluded) row to draw. */
  from: number;
  to: number;
  /** Room taken by the rows before and after, to keep the scrollbar honest. */
  before: number;
  after: number;
}

/** The rows to draw for a scrolled viewport, a few more than visible so scrolling stays smooth. */
export function rowWindow(scrollTop: number, viewport: number, rowHeight: number, total: number, overscan = 8): RowWindow {
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const last = Math.min(total, Math.ceil((scrollTop + viewport) / rowHeight) + overscan);
  const from = Math.min(first, total);
  const to = Math.max(from, last);
  return { from, to, before: from * rowHeight, after: (total - to) * rowHeight };
}

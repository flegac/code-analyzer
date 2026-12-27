/**
 * Ribbons: right-angled links that follow nearly the same corridor run side by side, evenly spaced, like the wires of a
 * cable, instead of at whatever lines the router found one by one. Only the middle line of a link is moved: where it
 * stands across the corridor, and which link takes which lane.
 */

/** A link whose middle line runs between two cards, as the router left it. */
export interface Run {
  index: number;
  /** Where the middle line stands, along the axis the link leaves its card on. */
  line: number;
  /** Where the link leaves and reaches its cards along that axis, and where across it. */
  sa: number;
  ca: number;
  sb: number;
  cb: number;
}

/** How many times less than the reach two runs must share of the corridor to belong to one ribbon. */
const RIBBON_OVERLAP = 2.5;

const between = (value: number, a: number, b: number): boolean => value > Math.min(a, b) + 1e-9 && value < Math.max(a, b) - 1e-9;

/** How many times the two outer pieces of `leg` cross the middle line of `run`, which stands at `line` for `run` and `at` for `leg`. */
const crossings = (run: Run, line: number, leg: Run, at: number): number =>
  (between(line, leg.sa, at) && between(leg.ca, run.ca, run.cb) ? 1 : 0) + (between(line, at, leg.sb) && between(leg.cb, run.ca, run.cb) ? 1 : 0);

/** The crossings two runs make with each other when they stand on `one` and `other`. */
const between2 = (a: Run, one: number, b: Run, other: number): number => crossings(a, one, b, other) + crossings(b, other, a, one);

/** The runs that overlap in the span they cover across the corridor, and stand within `reach` of each other, grouped. */
export function ribbons(runs: readonly Run[], reach: number): Run[][] {
  const parent = runs.map((_, at) => at);
  const find = (at: number): number => (parent[at] === at ? at : (parent[at] = find(parent[at])));
  const span = (run: Run): [number, number] => [Math.min(run.ca, run.cb), Math.max(run.ca, run.cb)];
  for (let i = 0; i < runs.length; i++) {
    for (let j = i + 1; j < runs.length; j++) {
      if (Math.abs(runs[i].line - runs[j].line) > reach) continue;
      const [[a0, a1], [b0, b1]] = [span(runs[i]), span(runs[j])];
      // they must share a stretch of the corridor, not only touch
      if (Math.min(a1, b1) - Math.max(a0, b0) <= reach / RIBBON_OVERLAP) continue;
      parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, Run[]>();
  runs.forEach((run, at) => groups.set(find(at), [...(groups.get(find(at)) ?? []), run]));
  return [...groups.values()].filter((group) => group.length > 1);
}

/**
 * Sets the runs of a ribbon on evenly spaced lines around their mean, in the order that makes them cross the fewest
 * times. `fits` tells whether a run may stand on a line (clear of the cards, past the stubs): when one may not, the
 * ribbon is left as it is.
 */
export function laneRibbon(group: readonly Run[], spacing: number, fits: (run: Run, line: number) => boolean): Map<number, number> | null {
  const count = group.length;
  const mean = group.reduce((sum, run) => sum + run.line, 0) / count;
  const lanes = group.map((_, at) => mean + (at - (count - 1) / 2) * spacing);
  // the first guess keeps the order the router found
  const order = group.map((_, at) => at).sort((p, q) => group[p].line - group[q].line || group[p].index - group[q].index);
  /** The crossings of the run on lane `p` with every other. */
  const around = (p: number): number => {
    let total = 0;
    for (let q = 0; q < count; q++) if (q !== p) total += between2(group[order[p]], lanes[p], group[order[q]], lanes[q]);
    return total;
  };
  let best = 0;
  for (let p = 0; p < count; p++) best += around(p);
  best /= 2;
  for (let sweep = 0; sweep < 24 && best > 0; sweep++) {
    let improved = false;
    for (let p = 0; p < count; p++) {
      for (let q = p + 1; q < count; q++) {
        // only the pairs that hold one of the two runs change; the pair of the two is in both sums, and counted once
        const pairOf = (): number => between2(group[order[p]], lanes[p], group[order[q]], lanes[q]);
        const was = around(p) + around(q) - pairOf();
        [order[p], order[q]] = [order[q], order[p]];
        const change = around(p) + around(q) - pairOf() - was;
        if (change < 0) [best, improved] = [best + change, true];
        else [order[p], order[q]] = [order[q], order[p]];
      }
    }
    if (!improved) break;
  }
  const lines = new Map<number, number>();
  for (let lane = 0; lane < count; lane++) {
    const run = group[order[lane]];
    if (!fits(run, lanes[lane])) return null;
    lines.set(run.index, lanes[lane]);
  }
  return lines;
}

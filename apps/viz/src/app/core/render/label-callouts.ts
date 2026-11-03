import { type LabelBox, separateLabels } from './label-separation';

export interface LabelSpot {
  id: string;
  /** Middle of the cluster on the screen, in pixels. */
  x: number;
  y: number;
  /** Radius of the cluster on the screen. */
  radiusPx: number;
  /** Size of its name. */
  width: number;
  height: number;
  /** The heavier, the more it holds its place and the likelier it keeps a name. */
  weight: number;
}

/** Where a name goes: over its cluster, out at the edge of the drawing, or nowhere. */
export type LabelPlace = { kind: 'inside'; x: number; y: number } | { kind: 'callout'; x: number; y: number } | { kind: 'hidden' };

export interface CalloutOptions {
  width: number;
  height: number;
  /** Most names set out at the edge: the biggest clusters keep theirs. */
  maxCallouts?: number;
}

const MAX_CALLOUTS = 30;
/** Always this many names are set out, however small the drawing. */
const MIN_CALLOUTS = 6;
const EDGE = 6;
/** How far an inside name may be pushed to clear the others, in name heights. */
const INSIDE_SHIFT = 3;
/** How far a callout may be pushed along the edge to clear the others, in name heights. */
const CALLOUT_SHIFT = 12;
/** A name sits inside its cluster when the cluster is at least this many times as wide as the name. */
const FITS = 1;
const FIXED_WEIGHT = 1e6;

/** The edge of the drawing: an ellipse round every cluster, `margin` clear of them, kept on the screen. */
function edgeOf(spots: readonly LabelSpot[], width: number, height: number, margin: number): { centre: { x: number; y: number }; reach: { x: number; y: number } } {
  const left = Math.max(0, Math.min(...spots.map((spot) => spot.x - spot.radiusPx)));
  const right = Math.min(width, Math.max(...spots.map((spot) => spot.x + spot.radiusPx)));
  const top = Math.max(0, Math.min(...spots.map((spot) => spot.y - spot.radiusPx)));
  const bottom = Math.min(height, Math.max(...spots.map((spot) => spot.y + spot.radiusPx)));
  return {
    centre: { x: (left + right) / 2, y: (top + bottom) / 2 },
    reach: { x: Math.max(1, (right - left) / 2 + margin), y: Math.max(1, (bottom - top) / 2 + margin) },
  };
}

/** Length of an ellipse (Ramanujan's approximation). */
const edgeLength = ({ x, y }: { x: number; y: number }): number => Math.PI * (3 * (x + y) - Math.sqrt((3 * x + y) * (x + 3 * y)));

/**
 * Where the names of the clusters go on the screen. A cluster big enough to hold its name keeps it at its middle, parted
 * a little from its neighbours. The others would only cover the drawing when seen from afar, so their names are set out
 * around it, like the labels of a diagram, each on the side where its cluster is, and parted from one another. The biggest
 * clusters keep a name, the others go without. Nothing is drawn here: the caller joins the names set out to their cluster.
 */
export function placeLabels(spots: readonly LabelSpot[], { width, height, maxCallouts = MAX_CALLOUTS }: CalloutOptions): Map<string, LabelPlace> {
  const places = new Map<string, LabelPlace>();
  const inside = spots.filter((spot) => 2 * spot.radiusPx >= spot.width * FITS);
  const outside = spots
    .filter((spot) => !inside.includes(spot))
    .sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id));
  const edge = edgeOf(spots, width, height, Math.max(0, ...outside.map((spot) => spot.height)));
  // the names must fit round the drawing: from afar only the biggest clusters keep one, and zooming in brings the others
  const room = Math.floor(edgeLength(edge.reach) / (0.7 * (outside.reduce((sum, spot) => sum + spot.width, 0) / Math.max(1, outside.length) || 1)));
  const allowed = Math.min(maxCallouts, Math.max(MIN_CALLOUTS, room));
  const callouts = outside.slice(0, allowed);
  for (const spot of outside.slice(allowed)) places.set(spot.id, { kind: 'hidden' });

  const keptInside = separateLabels(
    inside.map((spot): LabelBox => ({ id: spot.id, x: spot.x, y: spot.y, width: spot.width, height: spot.height, weight: spot.weight })),
    { maxShift: INSIDE_SHIFT * Math.max(1, ...inside.map((spot) => spot.height)) },
  );
  for (const spot of inside) {
    const at = keptInside.get(spot.id) ?? spot;
    places.set(spot.id, { kind: 'inside', x: at.x, y: at.y });
  }
  if (callouts.length === 0) return places;

  const { centre, reach } = edge;
  const tall = Math.max(...callouts.map((spot) => spot.height));

  const onScreen = (value: number, size: number, limit: number) => Math.max(size / 2 + EDGE, Math.min(limit - size / 2 - EDGE, value));
  const boxes: LabelBox[] = callouts.map((spot, index) => {
    const away = spot.x === centre.x && spot.y === centre.y ? (index * 2.4) % (2 * Math.PI) : Math.atan2((spot.y - centre.y) / reach.y, (spot.x - centre.x) / reach.x);
    const x = centre.x + Math.cos(away) * (reach.x + spot.width / 2);
    const y = centre.y + Math.sin(away) * (reach.y + spot.height / 2);
    return { id: spot.id, x: onScreen(x, spot.width, width), y: onScreen(y, spot.height, height), width: spot.width, height: spot.height, weight: spot.weight };
  });
  // the names kept over their cluster stay where they are: the others go round them
  const fixed = [...places].flatMap(([id, place]) => {
    const spot = inside.find((candidate) => candidate.id === id);
    return place.kind === 'inside' && spot ? [{ id: `fixed:${id}`, x: place.x, y: place.y, width: spot.width, height: spot.height, weight: FIXED_WEIGHT }] : [];
  });
  const parted = separateLabels([...boxes, ...fixed], { maxShift: CALLOUT_SHIFT * tall, iterations: 80 });
  for (const box of boxes) {
    const at = parted.get(box.id) ?? box;
    places.set(box.id, { kind: 'callout', x: onScreen(at.x, box.width, width), y: onScreen(at.y, box.height, height) });
  }
  return places;
}

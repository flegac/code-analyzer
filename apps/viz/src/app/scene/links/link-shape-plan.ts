import { linkPorts, type Port } from './link-orthogonal';
import { startsOnRow } from './link-span';
import { type RoutedEnds } from './link-routing-model';
import { ShapeScene } from './link-shape-scene';
import { sideKey } from './link-shape-taken';

/** The places kept for the ends on the sides of the cards, and the bundles. */

/** How near the ends of links must be, in card sizes, for them to travel as one bundle. */
const BUNDLE_REACH = 3;

/** Lanes a card keeps along each side at most, so that a link never runs far from it. */
const LANES = 4;

export interface Places {
  /** Where each link is best reached and left, along the side. */
  arrivals: ReadonlyMap<number, number>;
  departures: ReadonlyMap<number, number>;
  /** The links leaving from the row of a key. */
  keyed: ReadonlySet<number>;
  /** How far out each link that turns into a top or bottom side is to run. */
  lanes: ReadonlyMap<number, number>;
  bundles: ReadonlyMap<number, 'in' | 'out'>;
}

/**
 * Where each link is best left and reached on its cards. A start that is not on the row of a key may slide as well
 * as an end. Placed as near the height they come from as the side allows, so that they are as straight as they can
 * be, and in the order of the other ends, kept apart: whichever link is routed first then never takes the place
 * another needs, which no link routed later can undo.
 */
export function planPlaces(links: readonly RoutedEnds[], scene: ShapeScene): Places {
  const { a, b, axes, unit, gap, middle } = scene;
  const arrivals = new Map<number, number>();
  const departures = new Map<number, number>();
  const keyed = new Set<number>();
  const lanes = new Map<number, number>();
  type Meeting = { index: number; from: number; order: number; start: number; low: number; high: number; into: Map<number, number>; lane: boolean };
  const meetings = new Map<string, Meeting[]>();
  const meet = (key: string, index: number, port: Port, other: Port, into: Map<number, number>, lane = false): void => {
    // along a top or bottom side, the nearer a start from the right is in height, the further right it is reached, and
    // the other way round from the left: the farthest start takes the place farthest from where the others come from
    const across = Math.abs(port.sx) > 0.5;
    const from = across ? 0 : Math.sign(other.x - port.x) || 1;
    meetings.set(key, [...(meetings.get(key) ?? []), { index, from, order: across ? other.y : -port.sy * from * other.y, start: across ? other.y : other.x, low: port.low, high: port.high, into, lane: lane && !across }]);
  };
  links.forEach((link, index) => {
    linkPorts(link.source, link.target, axes, unit, a, b);
    if (link.source === link.target || !a.sided || !b.sided) return;
    meet(sideKey(link.target, b)!, index, b, a, arrivals, true);
    if (startsOnRow(link.source, link.target)) keyed.add(index);
    else meet(sideKey(link.source, a)!, index, a, b, departures);
  });
  for (const group of meetings.values()) {
    if (group.length < 2) continue;
    group.sort((p, q) => p.from - q.from || p.order - q.order || p.index - q.index);
    const { low, high } = group[0];
    const spacing = Math.min(gap, (high - low) / (group.length - 1));
    const places = group.map(({ start }) => Math.min(Math.max(start, low), high));
    for (let rank = 1; rank < places.length; rank++) places[rank] = Math.max(places[rank], places[rank - 1] + spacing);
    places[places.length - 1] = Math.min(places[places.length - 1], high);
    for (let rank = places.length - 2; rank >= 0; rank--) places[rank] = Math.min(places[rank], places[rank + 1] - spacing);
    group.forEach(({ index, into }, rank) => into.set(index, places[rank]));
    // links that come to a top or bottom side from the same way turn one inside the other, the farthest start running
    // the furthest out, so that their last runs lie side by side instead of on one another
    for (const way of new Set(group.map(({ from }) => from))) {
      const nested = group.filter(({ from, lane }) => from === way && lane);
      nested.forEach(({ index }, rank) => lanes.set(index, Math.min(nested.length - 1 - rank, LANES) * gap));
    }
  }

  // Links of one relation that reach one card from near each other, or leave one card for near ones: the way of a
  // bundle, which the router keeps together and parts where the ends do.
  const bundles = new Map<number, 'in' | 'out'>();
  {
    const ends = links.map((link) => {
      linkPorts(link.source, link.target, axes, unit, a, b);
      return { link, from: { x: a.x, y: a.y }, to: { x: b.x, y: b.y } };
    });
    const near = (p: { x: number; y: number }, q: { x: number; y: number }): boolean => Math.hypot(p.x - q.x, p.y - q.y) <= BUNDLE_REACH * middle;
    ends.forEach((one, index) => {
      if (one.link.source === one.link.target) return;
      const [into, out] = [ends.some((other) => other !== one && other.link.target === one.link.target && other.link.relation === one.link.relation && near(other.from, one.from)), ends.some((other) => other !== one && other.link.source === one.link.source && other.link.relation === one.link.relation && near(other.to, one.to))];
      if (into) bundles.set(index, 'in');
      else if (out) bundles.set(index, 'out');
    });
  }
  return { arrivals, departures, keyed, lanes, bundles };
}

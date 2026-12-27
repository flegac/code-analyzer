import type { GraphNode } from '../../graph/model/graph-node';
import { type OrthoShape, linkPortsOn, linkShapes } from './link-orthogonal';
import { type CurveStyle, DEFAULT_CURVE, type ScreenAxes, type SpanSide } from './link-span';
import { type Box, MAX_ROUTED, type RoutedEnds, point } from './link-routing-model';
import { ShapeScene } from './link-shape-scene';
import { TakenWays, alongOf, originOf, peerOf } from './link-shape-taken';
import { type Places, planPlaces } from './link-shape-plan';
import { addStraightLines, addTurns, edgeJoints } from './link-shape-candidates';
import { alignRibbons, goRound } from './link-shape-finish';

/** Works out the shapes of the links of a data model: their sides, slots and curves. */

/** What a card crossed costs against a link crossed, and what length and turns cost: a card in the way is worst. */
const CARD_COST = 500;

const LINK_COST = 2;

const LENGTH_COST = 0.02;

/** A change of direction costs more than which side of a card is used: a clear elbow beats a bent-over joint. */
const TURN_COST = 3;

/** What a run moving off the row of the key costs, so that the end holding the key only slides when it helps. */
const KEY_SLIDE_COST = 0.2;

/** What it costs to leave or reach a card by a side other than the one facing the other card. */
const SIDE_COST = 0.5;

/** Leaving by the top or bottom loses the row of the key: a little more than a change of left/right. */
const KEY_SIDE_COST = 0.5;

/** Turning near a companion is worth a little, but not lying on it: an early join never outweighs a shared run. */
const EARLY_JOIN_BONUS = 2;

/** What a link costs for each room it stands off the place kept for it on a card: low enough that neighbours may share it. */
const SLOT_COST = 0.5;

/** What a link costs for each room it runs off the lane kept for it along the card it reaches. */
const LANE_COST = 1;

/** The four borders a card can be left or reached across. */
const SIDES: readonly SpanSide[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

/**
 * How each right-angled link is to run (see `linkShapes`), with as few turns as the cards allow: the ends slid onto a
 * common line when their sides overlap, an elbow when they do not, and otherwise the middle line that crosses the
 * fewest cards and links. The cards are `obstacles`, seen along `axes`; `unit` is the radius of a node. The room kept
 * around links is in scene units, so zooming only changes how big the drawing looks, never the way it is routed.
 * Nothing for a link that meets no card, which is drawn straight.
 */
export function routeShapes(links: readonly RoutedEnds[], obstacles: readonly GraphNode[], axes: ScreenAxes, unit: number, style: CurveStyle = DEFAULT_CURVE): (OrthoShape | null)[] {
  const chosen: (OrthoShape | null)[] = links.map(() => null);
  if (links.length === 0 || links.length > MAX_ROUTED) return chosen;
  const boxes: Box[] = [];
  for (const node of obstacles) {
    const extent = node.meshes?.cardExtent?.();
    if (!extent || !Number.isFinite(node.x + node.y + node.z)) continue;
    point.set(node.x, node.y, node.z);
    boxes.push({ node, x: point.dot(axes.right), y: point.dot(axes.up), halfWidth: extent.width / 2, halfHeight: extent.height / 2 });
  }
  if (boxes.length === 0) return chosen;
  const scene = new ShapeScene(links, boxes, axes, unit, style);
  const taken = new TakenWays(scene);
  const places = planPlaces(links, scene);
  links.forEach((link, index) => {
    const best = routeLink(scene, taken, places, index, link);
    if (!best) return;
    chosen[index] = best;
    taken.keep(index, link, best);
  });
  goRound(scene, links, chosen);
  alignRibbons(scene, links, chosen);
  return chosen;
}

/** The shape of one link given what those before it took: its kind first, then where it turns, then other sides. */
function routeLink(scene: ShapeScene, taken: TakenWays, places: Places, index: number, link: RoutedEnds): OrthoShape | null {
  const { a, b, axes, unit, stub, gap, cardCrossings, lengthOf, trace } = scene;
  const { linkCrossings, jointCost, joinedShare, crowd, companionJoints, sharedArrival } = taken;
  const { arrivals, departures, keyed, lanes, bundles } = places;
  scene.portsOf(link);
  if (link.source === link.target || !a.sided || !b.sided) return null;
  taken.jointFar = Math.abs(a.sx) > 0.5 ? b.x : b.y;
  taken.bundle = bundles.get(index) ?? null;
  scene.enter(index);
  // it leaves across one side and reaches the card across the other: only then has its last run a lane of its own
  const turnsAcross = Math.abs(a.sx) > 0.5 !== Math.abs(b.sx) > 0.5;
  const naturalFrom: SpanSide = { x: Math.sign(a.sx), y: Math.sign(a.sy) };
  const naturalTo: SpanSide = { x: Math.sign(b.sx), y: Math.sign(b.sy) };
  const shapes = linkShapes(a, b, unit, stub);
  // a middle line just past a card in the way goes round it with the same two bends: offer it to the router
  shapes.push(...edgeJoints(scene, link));
  // the way already taken by the links going to the same card: ride it as soon as this link can reach it
  shapes.push(...companionJoints(link));
  // the way it runs is settled first: keeping runs apart may only slide ports, never add a bend
  let base: OrthoShape | null = null;
  let baseCost = Infinity;
  for (const shape of shapes) {
    const count = trace(shape);
    const score = CARD_COST * cardCrossings(link.source, link.target, count) + LINK_COST * linkCrossings(count, peerOf(link), originOf(link)) + LENGTH_COST * lengthOf(count) + TURN_COST * (count - 2) + jointCost(a, shape, peerOf(link), originOf(link), false);
    if (score < baseCost) [base, baseCost] = [shape, score];
  }
  if (!base) return null;
  // every candidate of the chosen kind has the same number of points: only where they turn may vary. A link to a
  // card whose way is already taken may add a bend to join it early, which a straight run can never do
  const family = shapes.filter((shape) => shape.kind === base!.kind || (base!.kind === 'straight' && shape.kind === 'joint' && joinedShare(a, shape, peerOf(link)) > 0));
  if (base.kind === 'straight') addStraightLines(family, scene, taken, places, index, link, base);
  else addTurns(family, scene, taken, places, index, link, base);
  let [best, cost] = [null as OrthoShape | null, Infinity];
  for (const shape of family) {
    const count = trace(shape);
    const cards = cardCrossings(link.source, link.target, count);
    const crossings = linkCrossings(count, peerOf(link), originOf(link));
    const joined = Math.max(joinedShare(a, shape, peerOf(link), originOf(link)), sharedArrival(link, shape));
    const score = CARD_COST * cards
      + LINK_COST * crossings
      + LENGTH_COST * lengthOf(count)
      + TURN_COST * (count - 2)
      + crowd(link.source, a, shape.slideA, gap, peerOf(link), originOf(link), true)
      + crowd(link.target, b, shape.slideB, gap, peerOf(link), originOf(link), false)
      + jointCost(a, shape, peerOf(link), originOf(link), true)
      + (keyed.has(index) ? (KEY_SLIDE_COST * Math.abs(shape.slideA)) / gap : 0)
      + (arrivals.has(index) ? (SLOT_COST * Math.abs(alongOf(b) + shape.slideB - arrivals.get(index)!)) / gap : 0)
      + (departures.has(index) ? (SLOT_COST * Math.abs(alongOf(a) + shape.slideA - departures.get(index)!)) / gap : 0)
      + (lanes.has(index) && turnsAcross && shape.kind === 'joint' ? (LANE_COST * Math.abs((shape.depth ?? 0) - lanes.get(index)!)) / gap : 0)
      // a common way is only allowed when it is clear: this pays for the bends of an early join
      - (cards === 0 && crossings === 0 ? EARLY_JOIN_BONUS * joined : 0);
    if (score < cost) [best, cost] = [shape, score];
  }
  if (!best) return null;

  // a card in the way is worse than a bent link: try the other borders before accepting that crossing
  if (cardCrossings(link.source, link.target, trace(best)) > 0) {
    let otherCost = cost;
    let otherSides: { from: SpanSide; to: SpanSide } | null = null;
    const sideCost = (side: SpanSide, natural: SpanSide, source: boolean): number => {
      const away = side.x !== natural.x || side.y !== natural.y ? SIDE_COST : 0;
      return away + (source && side.x === 0 ? KEY_SIDE_COST : 0);
    };
    for (const from of SIDES) {
      for (const to of SIDES) {
        if (from.x === naturalFrom.x && from.y === naturalFrom.y && to.x === naturalTo.x && to.y === naturalTo.y) continue;
        linkPortsOn(link.source, link.target, axes, unit, from, to, a, b);
        const penalty = sideCost(from, naturalFrom, true) + sideCost(to, naturalTo, false);
        const options = linkShapes(a, b, unit, stub);
        options.push(...edgeJoints(scene, link));
        options.push(...companionJoints(link));
        for (const shape of options) {
          const count = trace(shape);
          const score = CARD_COST * cardCrossings(link.source, link.target, count)
            + LINK_COST * linkCrossings(count, peerOf(link), originOf(link))
            + LENGTH_COST * lengthOf(count)
            + TURN_COST * (count - 2)
            + penalty
            + jointCost(a, shape, peerOf(link), originOf(link), true);
          if (score < otherCost) {
            otherCost = score;
            best = { ...shape, fromSide: from, toSide: to };
            otherSides = { from, to };
          }
        }
      }
    }
    linkPortsOn(link.source, link.target, axes, unit, otherSides?.from ?? naturalFrom, otherSides?.to ?? naturalTo, a, b);
  }
  return best;
}

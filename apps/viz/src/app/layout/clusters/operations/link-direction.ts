import { type NodeLink, pairKey } from './cluster-links';
import { clusterChains, siblingsHolding } from './nested-links';

/** The cluster around the clusters of the top level. */
const ROOT = '';

/** How far from correct a link going the way most of the traffic goes is, at worst: the greens stay well apart from the reds. */
export const MAJOR_REACH = 0.05;

/** Where the link of a use is among the uses between the two sibling clusters it goes between. */
export interface Direction {
  /** Whether it goes the way most of the uses between the two clusters go; an even split has a major way too. */
  major: boolean;
  /** The part of the uses between the two clusters that go its way, 0 to 1. */
  share: number;
}

/**
 * The way each use goes among the uses between the sub-clusters, side by side in one cluster, that hold its two ends:
 * the way most of them go is the major one. With as many uses each way, the major way is the one from the cluster that
 * sorts first, so that a tie is settled the same way every time. Keyed by `key(source, target)`. The pairs `skip` says so
 * (one cluster holds the other in the real organisation) have no major way.
 */
export function linkDirections(
  links: Iterable<NodeLink>,
  clusterOf: ReadonlyMap<string, string>,
  parentOf: ReadonlyMap<string, string | null>,
  key: (source: string, target: string) => string,
  skip: (a: string, b: string) => boolean = () => false,
): Map<string, Direction> {
  const chain = clusterChains(parentOf);
  const pairs = new Map<string, { from: string; forward: number; backward: number }>();
  const placed: { id: string; pair: string; from: string }[] = [];

  for (const { source, target, weight } of links) {
    const a = clusterOf.get(source);
    const b = clusterOf.get(target);
    if (a === undefined || b === undefined || a === b) continue;
    const found = siblingsHolding([ROOT, ...chain(a)], [ROOT, ...chain(b)]);
    if (!found || skip(found.from, found.to)) continue;
    const pairId = `${found.scope}\u0001${pairKey(found.from, found.to)}`;
    const first = found.from < found.to ? found.from : found.to;
    const pair = pairs.get(pairId) ?? pairs.set(pairId, { from: first, forward: 0, backward: 0 }).get(pairId)!;
    if (found.from === first) pair.forward += weight;
    else pair.backward += weight;
    placed.push({ id: key(source, target), pair: pairId, from: found.from });
  }

  const result = new Map<string, Direction>();
  for (const { id, pair: pairId, from } of placed) {
    const pair = pairs.get(pairId)!;
    const total = pair.forward + pair.backward;
    const forward = from === pair.from;
    const own = forward ? pair.forward : pair.backward;
    result.set(id, { major: forward ? pair.forward >= pair.backward : pair.backward > pair.forward, share: total === 0 ? 0.5 : own / total });
  }
  return result;
}

/**
 * The weight of a link for the colours of the problems, 0 (correct) to 1: green for the major way, red for the minor
 * one. The two ways never share colours: even at an even split the major way stays in the greens and the minor one in
 * the reds, as the weights go from 0 to MAJOR_REACH for the first and from 1 - MAJOR_REACH to 1 for the second.
 */
export function directionWeight({ major, share }: Direction): number {
  const clamped = Math.min(1, Math.max(0, share));
  return major ? MAJOR_REACH * (1 - 2 * (clamped - 0.5)) : 1 - MAJOR_REACH * 2 * clamped;
}

/**
 * How many times wider than usual a link is drawn: the minor way is thicker, the more so the fewer the uses that go
 * that way; the major way is drawn as usual.
 */
export function directionWidth({ major, share }: Direction): number {
  return major ? 1 : 1.5 + 3.5 * (1 - 2 * Math.min(0.5, Math.max(0, share)));
}

/** The weights of the two ways of a link between two clusters, by the uses each way has: the major one is the way with more, the way from `from` when even. */
export function pairWeights(forward: number, backward: number): { forward: number; backward: number } {
  const total = forward + backward;
  if (total <= 0) return { forward: 0, backward: 0 };
  const forwardMajor = forward >= backward;
  return {
    forward: directionWeight({ major: forwardMajor, share: forward / total }),
    backward: directionWeight({ major: !forwardMajor, share: backward / total }),
  };
}

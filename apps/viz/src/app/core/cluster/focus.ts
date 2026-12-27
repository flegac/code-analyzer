import type { ClusterLink } from './cluster-links';

/** The cluster looked at, the ones it exchanges with, and the arrows that join them. */
export interface Neighbourhood {
  key: string;
  /** What it uses, and what uses it (a cluster may be in both). */
  uses: ReadonlySet<string>;
  usedBy: ReadonlySet<string>;
  links: readonly ClusterLink[];
  /** The cluster and all its neighbours: what stays bright. */
  lit: ReadonlySet<string>;
}

/** More arrows than this around one cluster hide one another: the strongest are kept. */
const MAX_FOCUS_ARROWS = 24;

export function neighbourhood(pairs: readonly ClusterLink[], key: string, limit = MAX_FOCUS_ARROWS): Neighbourhood {
  const links = pairs
    .filter((pair) => pair.from === key || pair.to === key)
    .sort((a, b) => b.forward + b.backward - (a.forward + a.backward))
    .slice(0, limit);
  const uses = new Set<string>();
  const usedBy = new Set<string>();
  for (const { from, to, forward, backward } of links) {
    const [other, out, back] = from === key ? [to, forward, backward] : [from, backward, forward];
    if (out > 0) uses.add(other);
    if (back > 0) usedBy.add(other);
  }
  return { key, uses, usedBy, links, lit: new Set([key, ...uses, ...usedBy]) };
}

/** A neighbour this much weaker than the strongest one is not worth stepping back for. */
const CONTEXT_SHARE = 0.15;
/** Framing more neighbours than this would leave the cluster looked at too small. */
const MAX_CONTEXT = 8;

/** The neighbours a cluster is shown with: those it exchanges most with. */
export function contextOf(links: readonly ClusterLink[], key: string): string[] {
  const around = neighbourhood(links, key, MAX_CONTEXT).links;
  const weight = (link: ClusterLink): number => link.forward + link.backward;
  const least = CONTEXT_SHARE * Math.max(0, ...around.map(weight));
  return around.filter((link) => weight(link) >= least).map((link) => (link.from === key ? link.to : link.from));
}

interface Sphere {
  center: { x: number; y: number; z: number };
  radius: number;
}

/** Stepping back further than this many radii of the cluster would make it too small to see what it holds. */
export const MAX_STEP_BACK = 1.8;

/** The radius of the sphere centred on `middle` that holds it and all of `others`, as far as it stays big enough to be seen. */
export function radiusAround(middle: Sphere, others: readonly Sphere[]): number {
  const { x, y, z } = middle.center;
  const all = Math.max(middle.radius, ...others.map(({ center, radius }) => Math.hypot(center.x - x, center.y - y, center.z - z) + radius));
  return Math.min(all, MAX_STEP_BACK * middle.radius);
}

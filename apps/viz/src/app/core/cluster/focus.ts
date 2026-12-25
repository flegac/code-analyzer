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

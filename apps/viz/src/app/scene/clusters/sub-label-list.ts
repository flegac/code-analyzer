import { shortName } from '../../layout/clusters/operations/cluster-bounds';
import { type Point } from '../../layout/clusters/operations/point';
import { inGroup } from '../../layout/clusters/operations/layout-bubbles';
import type { SubLabel } from './sub-cluster-labels';

/** What is read of a cluster of the layout. */
interface Region {
  id: string;
  parent: string | null;
  depth: number;
  center: Point;
  radius: number;
  name?: string | undefined;
  /** False for a cluster drawn as one with the one around it. */
  shown?: boolean;
}

const NEUTRAL = '#6b7a99';

/**
 * The names of the clusters inside the ones being looked at (`frontier`): their centre, and the colour of the cluster
 * around them. The sub-clusters of communities are named once they are big enough on the screen, and `closed` gives each of those what to call it if it has no name.
 */
export function subLabels(solar: readonly Region[], frontier: ReadonlySet<string>, communities: boolean, colorOf: (id: string) => string | undefined, closed: ReadonlyMap<string, string> = new Map()): SubLabel[] {
  const byId = new Map(solar.map((cluster) => [cluster.id, cluster]));
  if (communities) {
    return solar
      .filter((cluster) => cluster.depth >= 2 && cluster.parent !== null && (cluster.name !== undefined || closed.has(cluster.id)) && cluster.shown !== false)
      .map((cluster): SubLabel => ({
        id: cluster.id,
        text: cluster.name ?? closed.get(cluster.id) ?? '',
        center: cluster.center,
        radius: cluster.radius,
        tier: 3,
        level: cluster.depth,
        color: colorOf(byId.get(cluster.parent ?? '')?.id ?? '') ?? NEUTRAL,
      }));
  }

  // the cluster of the layout that is a looked-at one may have been named after a folder below it
  const lookedAt = new Map<string, string>();
  for (const cluster of solar) {
    const group = [...frontier].find((id) => inGroup(cluster.id, id) && (cluster.parent === null || !inGroup(cluster.parent, id)));
    if (group !== undefined) lookedAt.set(cluster.id, group);
  }
  const list: SubLabel[] = [];
  for (const cluster of solar) {
    if (lookedAt.has(cluster.id) || cluster.shown === false || (cluster.id.startsWith('\u0000') && cluster.name === undefined && !closed.has(cluster.id))) continue;
    let above = cluster.parent;
    let hops = 1;
    while (above !== null && !lookedAt.has(above)) {
      above = byId.get(above)?.parent ?? null;
      hops++;
    }
    if (above === null) continue;
    list.push({ id: cluster.id, text: cluster.name ?? shortName(cluster.id), center: cluster.center, radius: cluster.radius, tier: hops === 1 ? 2 : 3, level: hops + 1, color: colorOf(lookedAt.get(above)!) ?? NEUTRAL });
  }
  return list;
}

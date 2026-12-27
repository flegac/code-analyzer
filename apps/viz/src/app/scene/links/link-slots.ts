import * as THREE from 'three';

import type { GraphNode } from '../../graph/model/graph-node';
import { sideInset } from '../nodes/card-border';
import { type ScreenAxes, facingSides, linkSpan } from './link-span';

/** Where the two ends of one link stand along the sides they leave and reach. */
export interface EndSlots {
  source?: number;
  target?: number;
}

/**
 * Links leaving or reaching the same side of a card are set in the order of the ends they lead to, and just far enough
 * apart: crossings between them are then avoided without moving any of them far from the place it first wanted.
 */
export function spreadLinkSlots(
  links: readonly { source: GraphNode; target: GraphNode }[],
  axes: ScreenAxes,
  unit: number,
): EndSlots[] {
  const slots = links.map(() => ({}) as EndSlots);
  const groups = new Map<string, { index: number; end: 'source' | 'target'; other: number; wanted: number; low: number; high: number }[]>();
  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  links.forEach((link, index) => {
    const sourceExtent = link.source.meshes?.cardExtent?.();
    const targetExtent = link.target.meshes?.cardExtent?.();
    if (!sourceExtent || !targetExtent || sourceExtent.width <= 0 || sourceExtent.height <= 0 || targetExtent.width <= 0 || targetExtent.height <= 0) return;
    if (!Number.isFinite(link.source.x + link.source.y + link.target.x + link.target.y)) return;
    linkSpan(link.source, link.target, axes, unit, from, to);
    const [sourceSide, targetSide] = facingSides(link.source.x, link.source.y, sourceExtent.width / 2, sourceExtent.height / 2, link.target.x, link.target.y, targetExtent.width / 2, targetExtent.height / 2);
    const add = (end: 'source' | 'target', node: GraphNode, extent: { width: number; height: number }, vertical: boolean, side: number, at: THREE.Vector3, otherNode: GraphNode): void => {
      const centre = vertical ? node.y : node.x;
      const half = vertical ? extent.height / 2 : extent.width / 2;
      const keep = sideInset(half);
      const key = `${node.id}\u0000${vertical ? `v${side}` : `h${side}`}`;
      groups.set(key, [
        ...(groups.get(key) ?? []),
        {
          index,
          end,
          other: vertical ? otherNode.y : otherNode.x,
          wanted: vertical ? at.dot(axes.up) : at.dot(axes.right),
          low: centre - half + keep,
          high: centre + half - keep,
        },
      ]);
    };
    add('source', link.source, sourceExtent, sourceSide.x !== 0, sourceSide.x || sourceSide.y, from, link.target);
    add('target', link.target, targetExtent, targetSide.x !== 0, targetSide.x || targetSide.y, to, link.source);
  });

  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const low = Math.max(...group.map((entry) => entry.low));
    const high = Math.min(...group.map((entry) => entry.high));
    if (high < low) continue;
    // the order of the other ends is the order along this side: two links to nearby places keep their places relative
    group.sort((a, b) => a.other - b.other || a.index - b.index);
    const gap = Math.min(2 * unit, (high - low) / (group.length - 1));
    const places = group.map((entry) => Math.max(low, Math.min(high, entry.wanted)));
    for (let rank = 1; rank < places.length; rank++) places[rank] = Math.max(places[rank], places[rank - 1] + gap);
    places[places.length - 1] = Math.min(places[places.length - 1], high);
    for (let rank = places.length - 2; rank >= 0; rank--) places[rank] = Math.min(places[rank], places[rank + 1] - gap);
    group.forEach((entry, rank) => {
      slots[entry.index][entry.end] = places[rank];
    });
  }
  return slots;
}

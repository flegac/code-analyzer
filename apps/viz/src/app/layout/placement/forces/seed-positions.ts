import type { GraphNode } from '../../../graph/model/graph-node';
import { fibonacciSphere } from '../../clusters/spheres/system-layout';
import type { SphereSystem } from '../../clusters/spheres/sphere-systems';
import { relaxedOnSphere } from './relax-cache';
import type { RelaxLink } from './sphere-relax';
import { separateOnSphere } from './sphere-separation';
import { assignRadii } from './spherical-constraint-force';

/** A use of one node by another, as far as the places are concerned. */
export interface SeedLink {
  source: string;
  target: string;
  weight: number;
}

/**
 * Puts nodes straight on the sphere the spherical constraint will keep them on. They start evenly spread in the order
 * of their ids; when `links` are given, the nodes of a system are then moved over their spheres so that the ones that
 * use one another come close (in a short layout bound to the spheres), whatever the sphere they are on.
 */
export function seedPositions(
  nodes: readonly GraphNode[],
  systemOf: (node: GraphNode) => Pick<SphereSystem, 'center' | 'radii'>,
  layerOf: (node: GraphNode) => number,
  links: readonly SeedLink[] = [],
  /** How far a node reaches around its place (half a card's diagonal, 0 for a plain node): cards closer than that are parted. */
  reachOf?: (node: GraphNode) => number,
  /** How far the cards keep the plain nodes. */
  pointReach = 0,
): void {
  const bySystem = new Map<readonly number[], { center: SphereSystem['center']; members: GraphNode[] }>();
  for (const node of nodes) {
    const { center, radii } = systemOf(node);
    const group = bySystem.get(radii) ?? { center, members: [] };
    group.members.push(node);
    bySystem.set(radii, group);
  }

  const linksOf = new Map<string, SeedLink[]>();
  for (const link of links) {
    for (const id of [link.source, link.target]) {
      const list = linksOf.get(id);
      if (list) list.push(link);
      else linksOf.set(id, [link]);
    }
  }

  for (const [radii, { center, members }] of bySystem) {
    const assigned = assignRadii(
      members.map((node) => ({ layer: layerOf(node), degree: node.readList('relation.in').length })),
      radii,
    );
    const ordered = members
      .map((node, index) => ({ node, radius: assigned[index] }))
      .sort((a, b) => a.radius - b.radius || (a.node.id < b.node.id ? -1 : a.node.id > b.node.id ? 1 : 0));

    const directions = new Float64Array(ordered.length * 3);
    const groups: number[] = [];
    for (let start = 0; start < ordered.length; ) {
      let end = start;
      while (end < ordered.length && ordered[end].radius === ordered[start].radius) end++;
      fibonacciSphere(end - start).forEach((point, offset) => directions.set([point.x, point.y, point.z], (start + offset) * 3));
      for (let index = start; index < end; index++) groups.push(start);
      start = end;
    }

    const indexOf = new Map(ordered.map(({ node }, index) => [node.id, index] as const));
    const relax: RelaxLink[] = [];
    const seen = new Set<SeedLink>();
    for (const { node } of ordered) {
      for (const link of linksOf.get(node.id) ?? []) {
        if (seen.has(link)) continue;
        seen.add(link);
        const a = indexOf.get(link.source);
        const b = indexOf.get(link.target);
        if (a !== undefined && b !== undefined && a !== b) relax.push({ a, b, weight: link.weight });
      }
    }
    directions.set(relaxedOnSphere(directions, groups, relax, ordered.map(({ node }) => node.id)));
    if (reachOf) {
      separateOnSphere(
        directions,
        groups,
        ordered.map(({ radius }) => radius),
        ordered.map(({ node }) => reachOf(node)),
        { pointReach },
      );
    }

    ordered.forEach(({ node, radius }, index) => {
      node.x = center.x + directions[index * 3] * radius;
      node.y = center.y + directions[index * 3 + 1] * radius;
      node.z = center.z + directions[index * 3 + 2] * radius;
      node.vx = 0;
      node.vy = 0;
      node.vz = 0;
    });
  }
}

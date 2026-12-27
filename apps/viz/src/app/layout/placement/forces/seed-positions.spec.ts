import { describe, expect, it } from 'vitest';

import { GraphNode } from '../../../graph/model/graph-node';
import { seedPositions } from './seed-positions';

const nodes = (count: number, prefix = 'n') => Array.from({ length: count }, (_, index) => new GraphNode(`${prefix}${String(index).padStart(3, '0')}`));
const distance = (node: GraphNode, center: { x: number; y: number; z: number }) => Math.hypot(node.x - center.x, node.y - center.y, node.z - center.z);

describe('seedPositions', () => {
  it('puts every node on one of the spheres of its system, around its centre', () => {
    const center = { x: 100, y: -50, z: 30 };
    const radii = [10, 20, 30];
    const list = nodes(40);

    seedPositions(list, () => ({ center, radii }), () => 0);

    for (const node of list) {
      const radius = distance(node, center);
      expect(radii.some((candidate) => Math.abs(candidate - radius) < 1e-6)).toBe(true);
    }
  });

  it('keeps a bound node on its sphere and gives each system its own centre', () => {
    const a = { center: { x: 0, y: 0, z: 0 }, radii: [5, 10] };
    const b = { center: { x: 500, y: 0, z: 0 }, radii: [5, 10] };
    const list = [...nodes(6, 'a'), ...nodes(6, 'b')];

    seedPositions(list, (node) => (node.id.startsWith('a') ? a : b), (node) => (node.id.endsWith('0') ? 2 : 0));

    expect(distance(list[0], a.center)).toBeCloseTo(10);
    expect(distance(list[6], b.center)).toBeCloseTo(10);
    expect(list.slice(0, 6).every((node) => distance(node, a.center) <= 10 + 1e-6)).toBe(true);
    expect(list.slice(6).every((node) => distance(node, b.center) <= 10 + 1e-6)).toBe(true);
  });

  it('spreads the nodes of a sphere apart and always the same way', () => {
    const first = nodes(30);
    const second = nodes(30).reverse();
    const system = { center: { x: 0, y: 0, z: 0 }, radii: [20] };

    seedPositions(first, () => system, () => 1);
    seedPositions(second, () => system, () => 1);

    const at = (list: GraphNode[], id: string) => list.find((node) => node.id === id)!;
    expect(at(first, 'n007').x).toBeCloseTo(at(second, 'n007').x);
    const gaps = first.flatMap((node, i) => first.slice(i + 1).map((other) => Math.hypot(node.x - other.x, node.y - other.y, node.z - other.z)));
    expect(Math.min(...gaps)).toBeGreaterThan(2);
  });

  it('brings the nodes that use one another close, whatever their ids', () => {
    const list = nodes(24);
    const links = [] as { source: string; target: string; weight: number }[];
    for (let i = 0; i < 24; i++) for (let j = i + 1; j < 24; j++) if (i % 2 === j % 2) links.push({ source: list[i].id, target: list[j].id, weight: 1 });
    const system = { center: { x: 0, y: 0, z: 0 }, radii: [50] };

    seedPositions(list, () => system, () => 1, links);

    const mean = (same: boolean) => {
      let sum = 0;
      let count = 0;
      for (let i = 0; i < 24; i++)
        for (let j = i + 1; j < 24; j++)
          if ((i % 2 === j % 2) === same) {
            sum += Math.hypot(list[i].x - list[j].x, list[i].y - list[j].y, list[i].z - list[j].z);
            count++;
          }
      return sum / count;
    };
    expect(mean(true)).toBeLessThan(mean(false) * 0.85);
  });

  it('keeps the cards of a sphere clear of one another even when the links pull them together', () => {
    const center = { x: 0, y: 0, z: 0 };
    const radii = [40];
    const list = nodes(20);
    const links = list.slice(1).map((node, index) => ({ source: list[index].id, target: node.id, weight: 5 }));

    seedPositions(list, () => ({ center, radii }), () => 0, links, () => 6);

    const gaps = list.flatMap((a, i) => list.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)));
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(12);
  });
});

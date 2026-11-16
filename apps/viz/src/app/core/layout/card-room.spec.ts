import { describe, expect, it } from 'vitest';

import type { Point } from '../cluster/cluster-bounds';
import type { CodeGraph, CodeNode } from '../graph/code-graph';
import { outerRadius } from '../projects/sphere-systems';
import { type PlacementOptions, placeGraph } from './placement';

const UNIT = 2;
const options: PlacementOptions = { systems: 'cluster', depth: 2, unit: UNIT, gap: 10, minSize: 2, layerOf: { model: 1, interface: 1, function: 2 }, groupAttribute: 'cluster' };
const card = (id: string, kind: CodeNode['kind'], cluster: string, width: number, height: number): CodeNode => ({ id, kind, attrs: { cluster, cardWidth: width, cardHeight: height, occupies: 6 } });
const point = (id: string, cluster: string): CodeNode => ({ id, kind: 'function', attrs: { cluster } });
const graphOf = (nodes: CodeNode[]): CodeGraph => ({ schema: 'code-graph/3', meta: {} as never, nodes, edges: [], views: [] });

const cluster = (name: string): CodeNode[] => [
  card(`model.${name}`, 'model', name, 9, 8),
  ...Array.from({ length: 4 }, (_, index) => card(`interface.${name}.${index}`, 'interface', name, 8, 6)),
  ...Array.from({ length: 12 }, (_, index) => point(`${name}::f${index}`, name)),
];
const graph = graphOf([...cluster('1'), ...cluster('2'), ...cluster('3')]);
const reachOf = (node: CodeNode) => (node.attrs?.['cardWidth'] ? Math.hypot(Number(node.attrs['cardWidth']), Number(node.attrs['cardHeight'])) / 2 * UNIT : 0);
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('the room of the cards', () => {
  const placement = placeGraph(graph, options);
  const at = (id: string) => placement.positions.get(id)!;
  const onSpheres = graph.nodes.filter((node) => node.kind !== 'model');

  it('keeps every card whole inside the spheres of its cluster', () => {
    for (const node of onSpheres) {
      const system = placement.systemOf(node.id)!;
      expect(distance(at(node.id), system.center) + reachOf(node)).toBeLessThanOrEqual(outerRadius(system) + 1e-6);
    }
  });

  it('keeps the cards of a cluster clear of one another and of its nodes', () => {
    for (const [index, a] of onSpheres.entries()) {
      for (const b of onSpheres.slice(index + 1)) {
        if (placement.systemOf(a.id) !== placement.systemOf(b.id) || reachOf(a) + reachOf(b) === 0) continue;
        expect(distance(at(a.id), at(b.id))).toBeGreaterThanOrEqual(Math.max(reachOf(a), reachOf(b)));
      }
    }
  });

  it('keeps the spheres clear of the card at the middle', () => {
    for (const name of ['1', '2', '3']) {
      const system = placement.systemOf(`model.${name}`)!;
      const middle = reachOf(graph.nodes.find((node) => node.id === `model.${name}`)!);
      for (const node of onSpheres.filter((candidate) => placement.systemOf(candidate.id) === system)) {
        expect(distance(at(node.id), system.center) - reachOf(node)).toBeGreaterThanOrEqual(middle);
      }
    }
  });

  it('keeps the clusters of cards apart', () => {
    const systems = placement.systems.filter((system) => system.id !== null);
    for (const [index, a] of systems.entries()) {
      for (const b of systems.slice(index + 1)) expect(distance(a.center, b.center)).toBeGreaterThanOrEqual(outerRadius(a) + outerRadius(b));
    }
  });
});

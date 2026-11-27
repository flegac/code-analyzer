import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { GraphNode } from '../graph/graph-node';
import { spreadLinkSlots } from './link-slots';

const axes = { right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) };

const card = (id: string, x: number, y: number): GraphNode => {
  const node = new GraphNode(id);
  Object.assign(node, { x, y, z: 0 });
  node.write('radius', 1);
  node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => ({ width: 10, height: 10 }) };
  return node;
};

describe('spreadLinkSlots', () => {
  it('sets several links leaving one side in the order of the cards they reach, apart along the side', () => {
    const source = card('a', 0, 0);
    const targets = [card('low', 60, 3), card('mid', 60, 1), card('high', 60, 2)];
    const links = targets.map((target) => ({ source, target }));
    const slots = spreadLinkSlots(links, axes, 1);

    // the targets stand at y=3, 1 and 2: their links leave in that order, not all at the same place
    expect(slots[0].source!).toBeGreaterThan(slots[2].source!);
    expect(slots[2].source!).toBeGreaterThan(slots[1].source!);
    const sorted = slots.map((slot) => slot.source!).sort((a, b) => a - b);
    expect(sorted[1] - sorted[0]).toBeGreaterThanOrEqual(2 - 1e-9);
    expect(sorted[2] - sorted[1]).toBeGreaterThanOrEqual(2 - 1e-9);
  });

  it('also spreads the arrivals on the side of the card reached', () => {
    const target = card('t', 60, 0);
    const links = [card('a', 0, 3), card('b', 0, 1), card('c', 0, 2)].map((source) => ({ source, target }));
    const slots = spreadLinkSlots(links, axes, 1);
    const sorted = slots.map((slot) => slot.target!).sort((a, b) => a - b);

    expect(sorted[1] - sorted[0]).toBeGreaterThanOrEqual(2 - 1e-9);
    expect(sorted[2] - sorted[1]).toBeGreaterThanOrEqual(2 - 1e-9);
    expect(slots[0].target!).toBeGreaterThan(slots[2].target!);
    expect(slots[2].target!).toBeGreaterThan(slots[1].target!);
  });

  it('leaves a lone link at the place the layout gives it', () => {
    const slots = spreadLinkSlots([{ source: card('a', 0, 0), target: card('b', 60, 2) }], axes, 1);
    expect(slots[0].source).toBeUndefined();
    expect(slots[0].target).toBeUndefined();
  });
});

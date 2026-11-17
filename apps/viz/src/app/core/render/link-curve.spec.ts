import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { GraphNode } from '../graph/graph-node';
import { KEY_TARGETS, encodeKeys } from '../graph/table-keys';
import { BatchedLinks, CURVE_SEGMENTS } from './batched-links';
import { headingOf, linkCurve } from './link-span';

const axes = { right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) };

const at = (id: string, x: number, y = 0, card?: { width: number; height: number; rows?: Record<string, number> }): GraphNode => {
  const node = new GraphNode(id);
  Object.assign(node, { x, y, z: 0 });
  node.write('radius', 1);
  if (card) node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => card, rowOffset: (member) => card.rows?.[member] ?? null };
  return node;
};

const newCurve = () => new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());

describe('linkCurve', () => {
  it('leaves the row of a key turned a little sideways, as straight as it can, and reaches a card above from below', () => {
    const satellite = at('sat', 0, 0, { width: 10, height: 6, rows: { 'sat/hub_hk': 1 } });
    satellite.write(KEY_TARGETS, encodeKeys([{ target: 'hub', columns: ['sat/hub_hk'], inferred: true }]));
    const hub = at('hub', 30, 40, { width: 10, height: 6 });
    const curve = newCurve();
    linkCurve(satellite, hub, axes, 1, curve);

    expect(curve.v0.x).toBeCloseTo(5);
    expect(curve.v0.y).toBeCloseTo(1);
    expect(curve.v3.y).toBeCloseTo(37);
    const start = headingOf(curve, false, new THREE.Vector3());
    const end = headingOf(curve, true, new THREE.Vector3());
    const straight = new THREE.Vector3().subVectors(curve.v3, curve.v0).normalize();
    // between the straight way and across the side, much nearer the straight way
    expect(start.x).toBeGreaterThan(straight.x);
    expect(start.dot(straight)).toBeGreaterThan(0.9);
    // it heads up into the bottom side of the hub, nearly straight
    expect(end.y).toBeGreaterThan(0);
    expect(end.dot(straight)).toBeGreaterThan(0.9);
  });

  it('aims at the middle of the card it reaches and stops at its border', () => {
    const satellite = at('sat', 0, 0, { width: 10, height: 6, rows: { 'sat/hub_hk': 1 } });
    satellite.write(KEY_TARGETS, encodeKeys([{ target: 'hub', columns: ['sat/hub_hk'], inferred: false }]));
    const hub = at('hub', 30, 5, { width: 10, height: 6 });
    const curve = newCurve();
    linkCurve(satellite, hub, axes, 1, curve);

    // from the row of the key (5, 1) to the middle (30, 5): it crosses the left side at x = 25
    expect(curve.v3.x).toBeCloseTo(25);
    expect(curve.v3.y).toBeCloseTo(1 + (4 * 20) / 25);
    const end = headingOf(curve, true, new THREE.Vector3());
    const aim = new THREE.Vector3(30, 5, 0).sub(curve.v3).normalize();
    expect(end.dot(aim)).toBeCloseTo(1);
  });

  it('is a straight line between plain nodes', () => {
    const curve = newCurve();
    linkCurve(at('a', 0), at('b', 10, 10), axes, 1, curve);
    const along = new THREE.Vector3().subVectors(curve.v3, curve.v0).normalize();
    for (const handle of [curve.v1, curve.v2]) expect(new THREE.Vector3().subVectors(handle, curve.v0).normalize().dot(along)).toBeCloseTo(1);
  });

  it('draws a reference of a table to itself as a loop out of its side and back in from the top', () => {
    const node = at('t', 0, 0, { width: 10, height: 6 });
    const curve = newCurve();
    linkCurve(node, node, axes, 1, curve);
    expect(curve.v0.x).toBeCloseTo(5);
    expect(curve.v3.y).toBeCloseTo(3);
    expect(curve.v1.x).toBeGreaterThan(5);
    expect(curve.v2.y).toBeGreaterThan(3);
  });
});

describe('BatchedLinks, curved', () => {
  it('draws a curved link as an unbroken run of segments from its start to its end', () => {
    const links = new BatchedLinks();
    links.set([{ source: at('a', 0, 0, { width: 4, height: 2 }), target: at('b', 20, 20, { width: 4, height: 2 }), color: '#fff' }], 1, 2, 1, true);
    links.update(axes);
    const start = links.object.geometry.getAttribute('instanceStart') as THREE.InterleavedBufferAttribute;
    const end = links.object.geometry.getAttribute('instanceEnd') as THREE.InterleavedBufferAttribute;
    expect(start.count).toBe(CURVE_SEGMENTS);
    for (let index = 1; index < CURVE_SEGMENTS; index++) {
      expect(start.getX(index)).toBeCloseTo(end.getX(index - 1));
      expect(start.getY(index)).toBeCloseTo(end.getY(index - 1));
    }
    // the dots follow the same curve
    const last = links.pointAt(0, 1, new THREE.Vector3());
    expect(last.x).toBeCloseTo(end.getX(CURVE_SEGMENTS - 1));
    expect(last.y).toBeCloseTo(end.getY(CURVE_SEGMENTS - 1));
  });
});

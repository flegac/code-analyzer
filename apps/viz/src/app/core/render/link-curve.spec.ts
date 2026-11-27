import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { GraphNode } from '../graph/graph-node';
import { KEY_TARGETS, encodeKeys } from '../graph/table-keys';
import { BatchedLinks, CURVE_SEGMENTS } from './batched-links';
import { DEFAULT_CURVE, facingSides, headingOf, linkCurve, oneWay } from './link-span';

const axes = { right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) };

const at = (id: string, x: number, y = 0, card?: { width: number; height: number; rows?: Record<string, number> }): GraphNode => {
  const node = new GraphNode(id);
  Object.assign(node, { x, y, z: 0 });
  node.write('radius', 1);
  if (card) node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => card, rowOffset: (member) => card.rows?.[member] ?? null };
  return node;
};

const newCurve = () => new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());

/** Whether a curve turns one way only (or not at all): its points all on one side of its chord. */
const turnsOneWay = (curve: THREE.CubicBezierCurve3): boolean => {
  const chord = curve.v3.clone().sub(curve.v0);
  const sides = curve.getPoints(32).map((point) => Math.sign(Math.round(chord.x * (point.y - curve.v0.y) - chord.y * (point.x - curve.v0.x)) || 0));
  return !(sides.includes(1) && sides.includes(-1));
};

describe('oneWay', () => {
  it('lays both handles along the chord of a curve that would make a slight S', () => {
    expect(oneWay(0, 0, 10, 1, 1, 0, -1, 0)).toEqual([true, true]);
  });

  it('leaves alone a curve that bends one way only', () => {
    expect(oneWay(0, 0, 10, 0, 0, 1, 0, 1)).toEqual([false, false]);
  });

  it('lays along the chord the handle that strays the least from it, when the S would be marked: one bend is left', () => {
    expect(oneWay(0, 0, 10, 10, 1, 0, -1, 0)).toEqual([true, false]);
    expect(oneWay(0, 0, 10, 10, 0.98, 0.2, -1, 0)).toEqual([true, false]);
    expect(oneWay(0, 0, 10, 10, 0.2, -0.98, -0.98, 0.2)).toEqual([false, true]);
  });
});

describe('linkCurve', () => {
  it('leaves and reaches the sides closest to one another, clear of their corners', () => {
    const satellite = at('sat', 0, 0, { width: 10, height: 6, rows: { 'sat/hub_hk': 1 } });
    satellite.write(KEY_TARGETS, encodeKeys([{ target: 'hub', columns: ['sat/hub_hk'], inferred: true }]));
    const hub = at('hub', 30, 40, { width: 10, height: 6 });
    const curve = newCurve();
    linkCurve(satellite, hub, axes, 1, curve);

    // the hub is mostly above: the link leaves the top of the satellite and reaches the bottom of the hub
    expect(curve.v0.y).toBeCloseTo(3);
    expect(curve.v0.x).toBeCloseTo(3);
    expect(curve.v3.y).toBeCloseTo(37);
    expect(curve.v3.x).toBeCloseTo(27);
    const start = headingOf(curve, false, new THREE.Vector3());
    const end = headingOf(curve, true, new THREE.Vector3());
    // both ends go out across the side of the card they touch, upwards; the curve bends one way only, no S
    expect(start.y).toBeGreaterThan(0.8);
    expect(end.y).toBeGreaterThan(0.8);
    expect(turnsOneWay(curve)).toBe(true);
  });

  it('aims at the middle of the card it reaches and stops at its border', () => {
    const satellite = at('sat', 0, 0, { width: 10, height: 6, rows: { 'sat/hub_hk': 1 } });
    satellite.write(KEY_TARGETS, encodeKeys([{ target: 'hub', columns: ['sat/hub_hk'], inferred: false }]));
    const hub = at('hub', 30, 5, { width: 10, height: 6 });
    const curve = newCurve();
    linkCurve(satellite, hub, axes, 1, curve);

    // the cards are side by side: the key row keeps the departure on the right of the satellite
    expect(curve.v3.x).toBeCloseTo(25);
    expect(curve.v3.y).toBeCloseTo(3.2);
    // nearly in line: it runs straight from the one to the other, rather than in an S
    const end = headingOf(curve, true, new THREE.Vector3());
    const chord = curve.v3.clone().sub(curve.v0).normalize();
    expect(end.x).toBeCloseTo(chord.x, 6);
    expect(end.y).toBeCloseTo(chord.y, 6);
  });

  it('keeps a straight run along the axis on a long link that already follows it', () => {
    const source = at('a', 0, 0, { width: 4, height: 4 });
    const target = at('b', 100, 4, { width: 4, height: 4 });
    const curve = newCurve();
    linkCurve(source, target, axes, 1, curve, true, 0, 0, DEFAULT_CURVE);
    // straight: every point on the line between its ends
    const chord = curve.v3.clone().sub(curve.v0).normalize();
    for (const t of [0.25, 0.5, 0.75]) expect(curve.getPoint(t).sub(curve.v0).cross(chord).length()).toBeLessThan(1e-6);
  });

  it('never turns one way then the other: no S where the cards stand nearly in line', () => {
    for (const [x, y] of [[30, 3], [30, 12], [40, -8], [12, 30]]) {
      const curve = newCurve();
      linkCurve(at('a', 0, 0, { width: 10, height: 6 }), at('b', x, y, { width: 10, height: 6 }), axes, 1, curve, true, 0, 0, DEFAULT_CURVE);
      expect(turnsOneWay(curve)).toBe(true);
    }
  });

  it('never starts back over the card it leaves, even with a large detour', () => {
    const source = at('a', 0, 0, { width: 10, height: 6 });
    const target = at('b', 0, 60, { width: 10, height: 6 });
    const curve = newCurve();
    linkCurve(source, target, axes, 1, curve, true, 100, 0, DEFAULT_CURVE);
    const start = headingOf(curve, false, new THREE.Vector3());
    expect(start.y).toBeGreaterThan(0);
  });

  it('keeps the ends of a diagonal link on the sides, clear of the corners', () => {
    const source = at('a', 0, 0, { width: 10, height: 10 });
    const target = at('b', 100, 100, { width: 10, height: 10 });
    const curve = newCurve();
    linkCurve(source, target, axes, 1, curve);

    // a 45° ray would meet both cards at a corner: it must land inside the middle 60% of each side
    expect(curve.v0.x).toBeCloseTo(5);
    expect(Math.abs(curve.v0.y)).toBeLessThanOrEqual(3 + 1e-6);
    expect(curve.v3.x).toBeCloseTo(95);
    expect(Math.abs(curve.v3.y - 100)).toBeLessThanOrEqual(3 + 1e-6);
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

describe('facingSides', () => {
  it('takes the pair whose sides stand farthest apart, not the one whose centres do', () => {
    // the centres part much more along x, but the wide card almost touches the other on that side
    const [from, to] = facingSides(0, 0, 100, 1, 120, 50, 5, 5);
    expect(from).toEqual({ x: 0, y: 1 });
    expect(to).toEqual({ x: 0, y: -1 });
  });

  it('uses the top/bottom pair when those sides are the farthest apart', () => {
    const [from, to] = facingSides(0, 0, 5, 5, 30, 100, 5, 5);
    expect(from).toEqual({ x: 0, y: 1 });
    expect(to).toEqual({ x: 0, y: -1 });
  });

  it('prefers left/right on a tie', () => {
    const [from, to] = facingSides(0, 0, 5, 5, 30, 30, 5, 5);
    expect(from).toEqual({ x: 1, y: 0 });
    expect(to).toEqual({ x: -1, y: 0 });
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
    const last = links.pointAt(0, 1, new THREE.Vector3());
    expect(last.x).toBeCloseTo(end.getX(CURVE_SEGMENTS - 1));
    expect(last.y).toBeCloseTo(end.getY(CURVE_SEGMENTS - 1));
  });
});

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { orbited, panShift, pointUnder, zoomedOnRect, type View } from './navigation';

const viewport = { width: 800, height: 600 };
const view = (): View => ({ position: new THREE.Vector3(0, 0, 100), target: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), fov: 50 });

describe('navigation', () => {
  it('moves the camera against the drag so that the scene follows the mouse', () => {
    const shift = panShift(view(), viewport, 100, 0);
    expect(shift.x).toBeLessThan(0);
    expect(shift.y).toBeCloseTo(0);
  });

  it('finds the point under the centre of the viewport at the target', () => {
    const point = pointUnder(view(), viewport, 400, 300);
    expect(point.length()).toBeCloseTo(0);
  });

  it('halves the distance for a rectangle of half the viewport, centred on it', () => {
    const zoomed = zoomedOnRect(view(), viewport, { x0: 200, y0: 150, x1: 600, y1: 450 });
    expect(zoomed.target.length()).toBeCloseTo(0);
    expect(zoomed.position.z).toBeCloseTo(50);
  });

  it('centres on a rectangle drawn off to the right', () => {
    const zoomed = zoomedOnRect(view(), viewport, { x0: 600, y0: 250, x1: 700, y1: 350 });
    expect(zoomed.target.x).toBeGreaterThan(0);
    expect(zoomed.position.x).toBeCloseTo(zoomed.target.x);
  });

  it('keeps the distance to the target while orbiting', () => {
    const turned = orbited(view(), 120, -40);
    expect(turned.position.distanceTo(new THREE.Vector3())).toBeCloseTo(100);
    expect(turned.position.x).not.toBeCloseTo(0);
  });
});

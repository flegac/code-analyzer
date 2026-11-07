import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { facing, turned } from './block-facing';

const centre = { x: 10, y: 0, z: 0 };

describe('facing', () => {
  it('leaves a block alone when the eye is right in front of it', () => {
    const turn = facing(centre, new THREE.Vector3(10, 0, 50), new THREE.Vector3(0, 1, 0));
    const at = turned({ x: 13, y: 2, z: 1 }, centre, turn);
    expect(at.x).toBeCloseTo(13);
    expect(at.y).toBeCloseTo(2);
    expect(at.z).toBeCloseTo(1);
  });

  it('turns the front of a block to an eye at its side, keeping the distances to the middle', () => {
    const turn = facing(centre, new THREE.Vector3(60, 0, 0), new THREE.Vector3(0, 1, 0));
    const front = turned({ x: 10, y: 0, z: 4 }, centre, turn);
    expect(front.x).toBeCloseTo(14);
    expect(front.z).toBeCloseTo(0);
    const right = turned({ x: 15, y: 0, z: 0 }, centre, turn);
    expect(Math.hypot(right.x - centre.x, right.z - centre.z)).toBeCloseTo(5);
  });
});

import * as THREE from 'three';

import { faceSpan } from './frame-span';

const SIZE = { width: 10, height: 4, depth: 2 };

describe('faceSpan', () => {
  it('is the box itself when the camera faces it', () => {
    expect(faceSpan(new THREE.Quaternion(), SIZE, 0)).toEqual({ width: 10, height: 4 });
  });

  it('shows the depth of the box seen from the side', () => {
    const side = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    const span = faceSpan(side, SIZE, 0);
    expect(span.width).toBeCloseTo(2);
    expect(span.height).toBeCloseTo(4);
  });

  it('keeps the room of the caption', () => {
    const side = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    expect(faceSpan(side, SIZE, 10).width).toBe(10);
  });
});

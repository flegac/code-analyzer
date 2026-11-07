import * as THREE from 'three';

import type { Point } from '../cluster/cluster-bounds';

const matrix = new THREE.Matrix4();

/** The turn that brings the front (+z) of something at `center` to face an eye, the top of it following `up`. */
export function facing(center: Point, eye: THREE.Vector3, up: THREE.Vector3): THREE.Quaternion {
  matrix.lookAt(eye, new THREE.Vector3(center.x, center.y, center.z), up);
  return new THREE.Quaternion().setFromRotationMatrix(matrix);
}

/** Where `home` goes when the block around `center` is turned by `turn`. */
export function turned(home: Point, center: Point, turn: THREE.Quaternion): Point {
  const offset = new THREE.Vector3(home.x - center.x, home.y - center.y, home.z - center.z).applyQuaternion(turn);
  return { x: center.x + offset.x, y: center.y + offset.y, z: center.z + offset.z };
}

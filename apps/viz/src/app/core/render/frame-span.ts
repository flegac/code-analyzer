import * as THREE from 'three';

/** How far a box of the given size reaches along a direction: the sum of its sides weighed by how much each lies along it. */
export const spanAlong = (direction: THREE.Vector3, size: { width: number; height: number; depth: number }): number =>
  Math.abs(direction.x) * size.width + Math.abs(direction.y) * size.height + Math.abs(direction.z) * size.depth;

const RIGHT = new THREE.Vector3();
const UP = new THREE.Vector3();

export interface FaceSpan {
  width: number;
  height: number;
}

/**
 * The rectangle, facing a camera of the given orientation, that holds a box of the given size: the box as that camera
 * sees it. It never gets narrower than `minWidth` so that a caption keeps its room.
 */
export function faceSpan(orientation: THREE.Quaternion, size: { width: number; height: number; depth: number }, minWidth: number): FaceSpan {
  RIGHT.set(1, 0, 0).applyQuaternion(orientation);
  UP.set(0, 1, 0).applyQuaternion(orientation);
  return { width: Math.max(spanAlong(RIGHT, size), minWidth), height: spanAlong(UP, size) };
}

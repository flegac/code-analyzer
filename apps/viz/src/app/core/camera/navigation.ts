import * as THREE from 'three';

export interface View {
  position: THREE.Vector3;
  target: THREE.Vector3;
  up: THREE.Vector3;
  fov: number;
}

export interface Viewport {
  width: number;
  height: number;
}

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Radians of rotation per pixel dragged. */
const ORBIT_SPEED = 0.006;
const PIXEL = 1;

interface Axes {
  front: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
}

function axesOf(view: View): Axes {
  const front = new THREE.Vector3().subVectors(view.target, view.position).normalize();
  const right = new THREE.Vector3().crossVectors(front, view.up).normalize();
  return { front, right, up: new THREE.Vector3().crossVectors(right, front).normalize() };
}

/** Height of the scene seen at the distance of the target, in world units. */
function visibleHeight(view: View): number {
  return 2 * view.position.distanceTo(view.target) * Math.tan(THREE.MathUtils.degToRad(view.fov / 2));
}

/** How far the camera and its target move so that the scene follows a drag of `dx`, `dy` pixels. */
export function panShift(view: View, viewport: Viewport, dx: number, dy: number): THREE.Vector3 {
  const { right, up } = axesOf(view);
  const perPixel = visibleHeight(view) / viewport.height;
  return right.multiplyScalar(-dx * perPixel).add(up.multiplyScalar(dy * perPixel));
}

/** The camera turned around its target by a drag of `dx`, `dy` pixels (left-right turns about the screen's vertical). */
export function orbited(view: View, dx: number, dy: number): { position: THREE.Vector3; up: THREE.Vector3 } {
  const { right, up } = axesOf(view);
  const rotation = new THREE.Quaternion()
    .setFromAxisAngle(up, -dx * ORBIT_SPEED)
    .multiply(new THREE.Quaternion().setFromAxisAngle(right, -dy * ORBIT_SPEED));
  const offset = new THREE.Vector3().subVectors(view.position, view.target).applyQuaternion(rotation);
  return { position: offset.add(view.target), up: view.up.clone().applyQuaternion(rotation) };
}

/** The point of the target's depth that is under the pixel (`x`, `y`) of the viewport. */
export function pointUnder(view: View, viewport: Viewport, x: number, y: number): THREE.Vector3 {
  const { right, up } = axesOf(view);
  const height = visibleHeight(view);
  const offsetX = ((x - viewport.width / 2) / viewport.height) * height;
  const offsetY = (-(y - viewport.height / 2) / viewport.height) * height;
  return view.target.clone().add(right.multiplyScalar(offsetX)).add(up.multiplyScalar(offsetY));
}

/** The view that has the rectangle drawn on the screen fill it: same direction, centred on the rectangle. */
export function zoomedOnRect(view: View, viewport: Viewport, rect: Rect, padding = 1): { position: THREE.Vector3; target: THREE.Vector3 } {
  const width = Math.max(Math.abs(rect.x1 - rect.x0), PIXEL);
  const height = Math.max(Math.abs(rect.y1 - rect.y0), PIXEL);
  const target = pointUnder(view, viewport, (rect.x0 + rect.x1) / 2, (rect.y0 + rect.y1) / 2);
  const scale = Math.max(width / viewport.width, height / viewport.height) * padding;
  const offset = new THREE.Vector3().subVectors(view.position, view.target).multiplyScalar(scale);
  return { position: target.clone().add(offset), target };
}

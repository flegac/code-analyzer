export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;

/**
 * How far along `direction` (a unit vector leaving the middle of a card) the border of the card is, as the screen shows
 * it: a card is a flat rectangle facing the camera, `right` and `up` being the axes of the screen.
 */
export function borderDistance(direction: Vec3, right: Vec3, up: Vec3, halfWidth: number, halfHeight: number): number {
  const across = Math.abs(dot(direction, right));
  const high = Math.abs(dot(direction, up));
  const toSide = across < 1e-6 ? Infinity : halfWidth / across;
  const toTop = high < 1e-6 ? Infinity : halfHeight / high;
  const distance = Math.min(toSide, toTop);
  return Number.isFinite(distance) ? distance : Math.max(halfWidth, halfHeight);
}

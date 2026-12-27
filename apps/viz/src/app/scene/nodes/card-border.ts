export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;

/** Share of the length of a side that a link keeps clear at each corner, never arriving there. */
export const SIDE_MARGIN = 0.2;

/** How far from either corner of a side of half-length `half` a link stands. */
export const sideInset = (half: number): number => 2 * half * SIDE_MARGIN;

/** Keeps a place `value` along a side centred at `center`, away from both its corners. */
export const alongSide = (value: number, center: number, half: number): number => {
  const keep = sideInset(half);
  return half > keep ? Math.max(center - half + keep, Math.min(center + half - keep, value)) : center;
};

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

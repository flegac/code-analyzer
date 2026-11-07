import type { Point } from './cluster-bounds';

export interface Sphere {
  center: Point;
  radius: number;
}

export interface Box {
  center: Point;
  width: number;
  height: number;
}

/** The rectangle in the drawing plane that holds every block. */
export function boxAround(blocks: readonly { center: Point; width: number; height: number }[]): Box {
  const left = Math.min(...blocks.map((block) => block.center.x - block.width / 2));
  const right = Math.max(...blocks.map((block) => block.center.x + block.width / 2));
  const bottom = Math.min(...blocks.map((block) => block.center.y - block.height / 2));
  const top = Math.max(...blocks.map((block) => block.center.y + block.height / 2));
  return { center: { x: (left + right) / 2, y: (bottom + top) / 2, z: 0 }, width: right - left, height: top - bottom };
}

/** A sphere around the spheres, centred on the middle of their centres. */
export function enclosing(spheres: readonly Sphere[]): Sphere {
  const mean = (axis: keyof Point) => spheres.reduce((sum, sphere) => sum + sphere.center[axis], 0) / spheres.length;
  const center = { x: mean('x'), y: mean('y'), z: mean('z') };
  const radius = Math.max(...spheres.map((sphere) => Math.hypot(sphere.center.x - center.x, sphere.center.y - center.y, sphere.center.z - center.z) + sphere.radius));
  return { center, radius };
}

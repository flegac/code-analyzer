import * as THREE from 'three';

import type { ScreenAxes } from './link-span';

/** A box of the view (a layer of a Data Vault, a schema of a data model), in the scene. */
export interface LayerBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** A box on the screen. */
export interface Area {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** The box `box` of the scene on the screen, in the plane at depth `z`. */
export function areaOnScreen(box: LayerBox, z: number, axes: ScreenAxes): Area {
  const a = new THREE.Vector3(box.left, box.bottom, z);
  const b = new THREE.Vector3(box.right, box.top, z);
  const [ax, ay, bx, by] = [a.dot(axes.right), a.dot(axes.up), b.dot(axes.right), b.dot(axes.up)];
  return { x0: Math.min(ax, bx), x1: Math.max(ax, bx), y0: Math.min(ay, by), y1: Math.max(ay, by) };
}

/** Whether any of the points (on the screen) stands out of `area`, by more than `slack`. */
export const leavesArea = (points: readonly { x: number; y: number }[], area: Area, slack = 1e-6): boolean =>
  points.some((at) => at.x < area.x0 - slack || at.x > area.x1 + slack || at.y < area.y0 - slack || at.y > area.y1 + slack);

/** The walls round `area`: what a way that must keep in it may not go through. */
export const wallsAround = (area: Area): { x0: number; y0: number; x1: number; y1: number }[] => {
  const far = 1e9;
  return [
    { x0: -far, y0: -far, x1: area.x0, y1: far },
    { x0: area.x1, y0: -far, x1: far, y1: far },
    { x0: area.x0, y0: -far, x1: area.x1, y1: area.y0 },
    { x0: area.x0, y0: area.y1, x1: area.x1, y1: far },
  ];
};

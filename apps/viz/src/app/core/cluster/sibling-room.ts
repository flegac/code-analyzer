import type { Point } from './cluster-bounds';
import { type Ball, enclosingBall, reachFrom } from './enclosing-sphere';

const CENTRES_TRIED = 24;

const between = (from: Point, to: Point, share: number): Point => ({
  x: from.x + (to.x - from.x) * share,
  y: from.y + (to.y - from.y) * share,
  z: from.z + (to.z - from.z) * share,
});

/**
 * The smallest sphere around `content`, `pad` further, that lies inside `room`: its middle is moved from the one of the
 * smallest sphere towards the one of the room until it fits. The room itself when the content reaches out of it.
 */
export function confined(content: readonly Ball[], pad: number, room: Ball): Ball {
  const free = enclosingBall(content);
  let found: Ball | undefined;
  for (let step = 0; step <= CENTRES_TRIED; step++) {
    const center = between(free.center, room.center, step / CENTRES_TRIED);
    const radius = reachFrom(center, content) + pad;
    const fits = Math.hypot(center.x - room.center.x, center.y - room.center.y, center.z - room.center.z) + radius <= room.radius;
    if (fits && (found === undefined || radius < found.radius)) found = { center, radius };
  }
  return found ?? { center: room.center, radius: room.radius };
}

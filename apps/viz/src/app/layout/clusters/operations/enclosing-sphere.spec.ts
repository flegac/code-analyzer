import { describe, expect, it } from 'vitest';

import { enclosingBall, enclosingSphere } from './enclosing-sphere';

describe('enclosingBall', () => {
  it('nearly finds the smallest sphere around points', () => {
    const { center, radius } = enclosingSphere([{ x: -3, y: 0, z: 0 }, { x: 3, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }]);
    expect(radius).toBeLessThan(3.05);
    expect(Math.abs(center.x)).toBeLessThan(0.05);
  });

  it('holds every ball, whatever their sizes', () => {
    const balls = [{ center: { x: 0, y: 0, z: 0 }, radius: 10 }, { center: { x: 30, y: 0, z: 0 }, radius: 2 }, { center: { x: 5, y: 20, z: 3 }, radius: 4 }];
    const { center, radius } = enclosingBall(balls);
    for (const ball of balls) expect(Math.hypot(ball.center.x - center.x, ball.center.y - center.y, ball.center.z - center.z) + ball.radius).toBeLessThanOrEqual(radius + 1e-9);
    expect(radius).toBeLessThan(23);
  });
});

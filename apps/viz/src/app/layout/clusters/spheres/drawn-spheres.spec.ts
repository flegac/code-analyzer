import { describe, expect, it } from 'vitest';
import { type DrawnRegion, seenBalls } from './drawn-spheres';

const region = (id: string, parent: string | null, shown: boolean): DrawnRegion => ({ id, parent, shown, radius: 1, center: { x: 0, y: 0, z: 0 } }) as DrawnRegion;

describe('seenBalls', () => {
  it('gives a cluster drawn as one with its envelope the sphere of that one', () => {
    const balls = seenBalls([region('a', null, true), region('a.b', 'a', false), region('a.b.c', 'a.b', true)]);
    expect([...balls].map(([id, ball]) => [id, ball.id])).toEqual([['a', 'a'], ['a.b', 'a'], ['a.b.c', 'a.b.c']]);
  });
});

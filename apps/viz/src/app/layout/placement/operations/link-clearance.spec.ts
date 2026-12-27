import { describe, expect, it } from 'vitest';
import { type ClearanceBox, type ClearanceLink, clearLinks } from './link-clearance';

const box = (id: string, x: number, y: number, size = 10, room = 0): ClearanceBox => ({ id, center: { x, y, z: 0 }, width: size, height: size, room });
const link = (source: string, target: string): ClearanceLink => ({ source, target, sourceOffset: { x: 0, y: 0, z: 0 }, targetOffset: { x: 0, y: 0, z: 0 } });
const options = { clearance: 1, gap: 2 };

describe('clearLinks', () => {
  it('leaves boxes alone when no link crosses them', () => {
    const result = clearLinks([box('a', 0, 20), box('b', 0, -20), box('c', 30, 0)], [link('a', 'b')], options);
    expect(result.get('c')).toEqual({ x: 30, y: 0, z: 0 });
  });

  it('moves a box a link runs through to its nearest side', () => {
    const result = clearLinks([box('a', 0, 40), box('b', 0, -40), box('c', 2, 0)], [link('a', 'b')], options);
    expect(result.get('c')!.x).toBeGreaterThan(5 + 1);
    expect(result.get('a')).toEqual({ x: 0, y: 40, z: 0 });
  });

  it('pushes the neighbours the moved box now overlaps', () => {
    const result = clearLinks([box('a', 0, 40), box('b', 0, -40), box('c', 2, 0), box('d', 14, 0)], [link('a', 'b')], options);
    const c = result.get('c')!;
    const d = result.get('d')!;
    expect(d.x - c.x).toBeGreaterThanOrEqual(10 + 2 / 2);
  });

  it('may use the room of a row when the sides are far', () => {
    const result = clearLinks([box('a', -30, 0), box('b', 30, 0), box('c', 0, 0, 10, 20)], [link('a', 'b')], options);
    expect(Math.abs(result.get('c')!.y)).toBeGreaterThan(5);
  });
});

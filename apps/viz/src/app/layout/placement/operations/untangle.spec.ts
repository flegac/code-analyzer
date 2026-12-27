import { describe, expect, it } from 'vitest';

import type { Point } from '../../clusters/operations/cluster-bounds';
import { crossesBox } from '../../clusters/operations/segment-box';
import { type Disc, untangle } from './untangle';

const size = { width: 8, height: 4 };
const sizeOf = () => size;
const single = (id: string, x: number, y: number): Disc => ({ id, radius: Math.hypot(8, 4) / 2, offsets: new Map([[id, { x: 0, y: 0, z: 0 }]]), x, y });
const at = (discs: readonly Disc[], card: string): Point => {
  const disc = discs.find((each) => each.offsets.has(card))!;
  const offset = disc.offsets.get(card)!;
  return { x: disc.x + offset.x, y: disc.y + offset.y, z: 0 };
};
const overlapping = (discs: readonly Disc[], gap: number): boolean =>
  discs.some((a, i) => discs.some((b, j) => j > i && Math.hypot(a.x - b.x, a.y - b.y) < a.radius + b.radius + gap - 1e-6));

describe('untangle', () => {
  it('moves a table out of the way of a link between two others, the circles kept apart', () => {
    // a reference from a to b runs straight over c
    const discs = [single('a', 0, 0), single('c', 20, 0), single('b', 40, 0)];
    untangle(discs, [{ source: 'a', target: 'b' }], sizeOf, 2, { turns: 0 });

    const [a, b, c] = ['a', 'b', 'c'].map((card) => at(discs, card));
    expect(crossesBox(a.x + 4, a.y, b.x, b.y, { x: c.x, y: c.y, halfWidth: 4, halfHeight: 2 }, 0)).toBe(false);
    expect(overlapping(discs, 2)).toBe(false);
  });

  it('turns a satellite standing above its hub to its side: the link does not leave its card back over it', () => {
    const cluster: Disc = {
      id: 'hub',
      radius: 12,
      offsets: new Map([
        ['hub', { x: 0, y: -6, z: 0 }],
        ['sat', { x: 0, y: 6, z: 0 }],
      ]),
      x: 0,
      y: 0,
    };
    untangle([cluster], [{ source: 'sat', target: 'hub' }], sizeOf, 2, { turns: 12 });

    const [sat, hub] = ['sat', 'hub'].map((card) => at([cluster], card));
    expect(Math.abs(sat.x - hub.x)).toBeGreaterThanOrEqual(size.width);
    expect(Math.hypot(sat.x - hub.x, sat.y - hub.y)).toBeCloseTo(12);
  });

  it('does not draw a table towards the layer apart it refers to when its way there is clear: the layout does not stretch', () => {
    const discs = [single('a', 0, 0), single('b', 0, 30), single('c', 30, 15)];
    untangle(discs, [{ source: 'a', target: 'elsewhere', away: 1 }, { source: 'b', target: 'c' }], sizeOf, 2, { turns: 0 });
    const a = at(discs, 'a');
    expect([a.x, a.y]).toEqual([0, 0]);
  });

  it('leaves the way clear to a table laid out apart, on the side it stands', () => {
    // the hub refers to a table far to the right, past its satellite
    const cluster: Disc = {
      id: 'hub',
      radius: 12,
      offsets: new Map([
        ['hub', { x: -6, y: 0, z: 0 }],
        ['sat', { x: 6, y: 0, z: 0 }],
      ]),
      x: 0,
      y: 0,
    };
    untangle([cluster], [{ source: 'sat', target: 'hub' }, { source: 'hub', target: 'elsewhere', away: 1 }], sizeOf, 2, { turns: 12 });

    const [sat, hub] = ['sat', 'hub'].map((card) => at([cluster], card));
    expect(crossesBox(hub.x, hub.y, 1000, hub.y, { x: sat.x, y: sat.y, halfWidth: 4, halfHeight: 2 }, 0)).toBe(false);
  });
});

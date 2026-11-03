import { describe, expect, it } from 'vitest';

import { layoutOnSphere } from './system-layout';
import { crossingCost, tiesOf } from './crossings';
import { alongAxis, directedKey } from './flow';
import { packSpheres } from './system-pack';

const distance = (a: { x: number; y: number; z: number }, b: typeof a) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const discs = (count: number, radius = 10) => Array.from({ length: count }, (_, i) => ({ id: `c${i}`, radius }));
const key = (a: string, b: string) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);
const GAP = 4;

function noOverlap(packed: ReturnType<typeof packSpheres>, list: { id: string; radius: number }[], sun = 0) {
  const at = (id: string) => packed.centers.get(id)!;
  for (const [i, a] of list.entries()) {
    if (sun > 0) expect(Math.hypot(at(a.id).x, at(a.id).y, at(a.id).z)).toBeGreaterThanOrEqual(sun + a.radius + GAP - 0.6);
    for (const b of list.slice(i + 1)) expect(distance(at(a.id), at(b.id))).toBeGreaterThanOrEqual(a.radius + b.radius + GAP - 0.6);
  }
}

describe('packSpheres', () => {
  it('puts a lone sphere at the origin, or against the sun', () => {
    expect(packSpheres(discs(1), new Map(), GAP).centers.get('c0')).toEqual({ x: 0, y: 0, z: 0 });
    const next = packSpheres(discs(1), new Map(), GAP, 30);
    expect(next.centers.get('c0')!.x).toBe(30 + 10 + GAP);
    expect(next.radius).toBe(30 + 10 + GAP + 10);
  });

  it('keeps every sphere clear of the others and of the sun', () => {
    for (const count of [2, 3, 5, 9, 25, 70]) noOverlap(packSpheres(discs(count), new Map(), GAP), discs(count));
    noOverlap(packSpheres(discs(12), new Map(), GAP, 40), discs(12), 40);
  });

  it('holds all of them in the sphere it reports', () => {
    const packed = packSpheres(discs(30), new Map(), GAP, 25);
    for (const disc of discs(30)) {
      const at = packed.centers.get(disc.id)!;
      expect(Math.hypot(at.x, at.y, at.z) + disc.radius).toBeLessThanOrEqual(packed.radius + 1e-6);
    }
    expect(packed.radius).toBeGreaterThanOrEqual(25);
  });

  it('puts a few spheres in one plane', () => {
    for (const count of [2, 3]) {
      const packed = packSpheres(discs(count), new Map(), GAP);
      expect(packed.planar).toBe(true);
      for (const at of packed.centers.values()) expect(at.z).toBe(0);
    }
  });

  it('goes spatial for a crowd, where a plane would cost too much room', () => {
    expect(packSpheres(discs(60), new Map(), GAP).planar).toBe(false);
  });

  it('is never bigger than the spheres on a shell', () => {
    for (const [count, sun] of [[8, 0], [20, 0], [20, 60], [45, 30], [90, 0]] as const) {
      const list = discs(count);
      const packed = packSpheres(list, new Map(), GAP, sun);
      const shell = layoutOnSphere(list, new Map(), GAP, sun > 0 ? sun + 10 + GAP : 0);
      expect(packed.radius).toBeLessThanOrEqual(Math.max(sun, shell.radius + 10) * 1.25 + 1e-6);
    }
  });

  it('fills the room inside a big sun-less group instead of leaving it hollow', () => {
    const packed = packSpheres(discs(60), new Map(), GAP);
    const inner = [...packed.centers.values()].filter((at) => Math.hypot(at.x, at.y, at.z) < packed.radius * 0.5);
    expect(inner.length).toBeGreaterThan(3);
  });

  it('packs the spheres of different sizes without wasting the room of the small ones', () => {
    const mixed = [{ id: 'big', radius: 40 }, ...Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, radius: 8 }))];
    const packed = packSpheres(mixed, new Map(), GAP);
    noOverlap(packed, mixed);
    expect(packed.radius).toBeLessThan(40 + 8 * 2 * 4);
  });

  it('draws related spheres together', () => {
    const list = discs(14);
    const pulled = packSpheres(list, new Map([[key('c0', 'c9'), 10]]), GAP);
    const free = packSpheres(list, new Map(), GAP);
    expect(distance(pulled.centers.get('c0')!, pulled.centers.get('c9')!)).toBeLessThan(distance(free.centers.get('c0')!, free.centers.get('c9')!));
  });

  it('gives the same result for the same input', () => {
    const weights = new Map([[key('c1', 'c4'), 3]]);
    expect(packSpheres(discs(11), weights, GAP, 12)).toEqual(packSpheres(discs(11), weights, GAP, 12));
  });

  it('copes with no sphere', () => {
    expect(packSpheres([], new Map(), GAP, 5)).toEqual({ centers: new Map(), radius: 5, planar: true });
  });
});

describe('packSpheres in a plane', () => {
  it('keeps every centre in one plane when asked, whatever the room it costs', () => {
    const discs = Array.from({ length: 12 }, (_, index) => ({ id: `s${index}`, radius: 5 }));

    const packed = packSpheres(discs, new Map(), 2, 0, true);

    expect(packed.planar).toBe(true);
    for (const centre of packed.centers.values()) expect(centre.z).toBe(0);
  });
});

describe('packSpheres with a flow', () => {
  const chain = ['a', 'b', 'c', 'd', 'e', 'f'];
  const list = chain.map((id) => ({ id, radius: 10 }));
  const pull = new Map(chain.slice(1).map((id, at) => [key(chain[at], id), 1] as const));
  const flow = new Map(chain.slice(1).map((id, at) => [directedKey(chain[at], id), 1] as const));
  const forwards = (packed: ReturnType<typeof packSpheres>): number => {
    let count = 0;
    chain.slice(1).forEach((id, at) => {
      const from = packed.centers.get(chain[at])!;
      const to = packed.centers.get(id)!;
      if (alongAxis(to.x - from.x, to.y - from.y) > 0) count++;
    });
    return count;
  };

  it('turns the arrangement so that most of the uses go to the right and down', () => {
    expect(forwards(packSpheres(list, pull, GAP, 0, true, flow))).toBeGreaterThanOrEqual(chain.length - 3);
  });

  it('does it whichever way the uses are given', () => {
    const reversed = new Map(chain.slice(1).map((id, at) => [directedKey(id, chain[at]), 1] as const));
    const packed = packSpheres(list, pull, GAP, 0, true, reversed);
    let backwards = 0;
    chain.slice(1).forEach((id, at) => {
      const from = packed.centers.get(id)!;
      const to = packed.centers.get(chain[at])!;
      if (alongAxis(to.x - from.x, to.y - from.y) > 0) backwards++;
    });
    expect(backwards).toBeGreaterThanOrEqual(chain.length - 3);
  });

  it('only turns the arrangement: the room and the spheres apart are the same', () => {
    const plain = packSpheres(list, pull, GAP, 0, true);
    const flowing = packSpheres(list, pull, GAP, 0, true, flow);
    noOverlap(flowing, list);
    expect(flowing.radius).toBeCloseTo(plain.radius, 6);
  });

  it('is the same every time', () => {
    expect(packSpheres(list, pull, GAP, 0, true, flow)).toEqual(packSpheres(list, pull, GAP, 0, true, flow));
  });
});

describe('packSpheres and the crossings', () => {
  const ring = Array.from({ length: 9 }, (_, i) => ({ id: `r${i}`, radius: 10 }));
  const pull = new Map(ring.map((disc, at) => [key(disc.id, ring[(at + 1) % ring.length].id), 1] as const));
  const spokes = new Map([...pull, ...ring.slice(0, 6).map((disc, at) => [key(disc.id, ring[at + 3].id), 0.4] as const)]);

  const costOf = (packed: ReturnType<typeof packSpheres>, weights: Map<string, number>): number => {
    const position = Float64Array.from(ring.flatMap((disc) => [packed.centers.get(disc.id)!.x, packed.centers.get(disc.id)!.y, 0]));
    return crossingCost(position, ring.map((disc) => disc.radius), 0, tiesOf(ring.map((disc) => disc.id), weights, key));
  };

  it('draws a ring of related spheres without any link crossing another', () => {
    expect(costOf(packSpheres(ring, pull, GAP, 0, true), pull)).toBe(0);
  });

  it('does not let the direction of the uses bring the crossings back', () => {
    const flow = new Map(ring.map((disc, at) => [directedKey(ring[(at + 1) % ring.length].id, disc.id), 1] as const));
    const plain = costOf(packSpheres(ring, spokes, GAP, 0, true), spokes);
    expect(costOf(packSpheres(ring, spokes, GAP, 0, true, flow), spokes)).toBeCloseTo(plain, 9);
  });

  it('keeps the spheres apart', () => {
    noOverlap(packSpheres(ring, spokes, GAP, 0, true), ring);
  });
});

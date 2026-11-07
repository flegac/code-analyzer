import { describe, expect, it } from 'vitest';

import { outerRadius } from './sphere-systems';
import { solarSystem } from './solar-system';

const options = { depth: 2, unit: 1, gap: 4, minSize: 3 };
const distance = (a: { x: number; y: number; z: number }, b: typeof a) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** `organism` with `core` (files a and b, six functions each), `web` (file c, six functions) and a lone `util` function. */
const ids = [
  'organism',
  'organism.core',
  'organism.core.a',
  'organism.core.b',
  'organism.web',
  'organism.web.c',
  'organism::util',
  ...[0, 1, 2, 3, 4, 5].flatMap((i) => ['organism.core.a', 'organism.core.b', 'organism.web.c'].map((file) => `${file}::f${i}`)),
];

describe('solarSystem', () => {
  const solar = solarSystem(ids, [], options);
  const byId = new Map(solar.clusters.map((cluster) => [cluster.id, cluster]));

  it('nests the clusters like the hierarchy', () => {
    expect(byId.get('organism')?.parent).toBeNull();
    expect(byId.get('organism.core')?.parent).toBe('organism');
    expect(byId.get('organism.core.a')?.parent).toBe('organism.core');
    expect(byId.get('organism.web.c')?.parent).toBe('organism.web');
  });

  it('puts every node in the cluster that holds it', () => {
    expect(solar.clusterOf.get('organism.core.a::f3')).toBe('organism.core.a');
    expect(solar.clusterOf.get('organism.web.c::f0')).toBe('organism.web.c');
    expect(solar.clusterOf.get('organism::util')).toBe('organism');
    expect(solar.clusterOf.size).toBe(ids.length);
  });

  it('puts a sub-cluster inside the sphere of its parent', () => {
    for (const cluster of solar.clusters) {
      const parent = cluster.parent ? byId.get(cluster.parent) : undefined;
      if (parent) expect(distance(cluster.center, parent.center) + cluster.radius).toBeLessThanOrEqual(parent.radius + 1e-6);
    }
  });

  it('keeps sister clusters apart', () => {
    const [a, b] = ['organism.core.a', 'organism.core.b'].map((id) => byId.get(id)!);
    expect(distance(a.center, b.center)).toBeGreaterThanOrEqual(a.radius + b.radius + options.gap - 0.6);
    const [core, web] = ['organism.core', 'organism.web'].map((id) => byId.get(id)!);
    expect(distance(core.center, web.center)).toBeGreaterThanOrEqual(core.radius + web.radius + options.gap - 0.6);
  });

  it('keeps the sub-clusters clear of the spheres the nodes of a cluster sit on, inside its own sphere', () => {
    const own = solar.systems.find((system) => system.id === 'organism')!;
    expect(own.center).toEqual(byId.get('organism')!.center);
    for (const sub of solar.clusters.filter((cluster) => cluster.parent === 'organism')) {
      const reach = distance(sub.center, own.center);
      const inside = reach + sub.radius <= own.radii[0] + 1e-6;
      const outside = reach >= outerRadius(own) + sub.radius - 0.6;
      expect(inside || outside).toBe(true);
    }
    expect(outerRadius(own)).toBeLessThan(byId.get('organism')!.radius);
  });

  it('does not grow with the depth of the hierarchy', () => {
    const deep = ['a', 'a.b', 'a.b.c', 'a.b.c.d', 'a.b.c.d.e', 'a.b.c.d.e.f', ...Array.from({ length: 30 }, (_, i) => `a.b.c.d.e.f::n${i}`)];
    const flat = ['a', ...Array.from({ length: 30 }, (_, i) => `a::n${i}`)];

    const radius = (list: string[]) => solarSystem(list, [], { ...options, minSize: 3 }).clusters.find((cluster) => cluster.parent === null)!.radius;

    // a level costs a few node radii, not a multiple of what is inside
    expect(radius(deep)).toBeLessThan(radius(flat) + 6 * 5);
  });

  it('makes bigger spheres for bigger clusters', () => {
    expect(byId.get('organism.core')!.radius).toBeGreaterThan(byId.get('organism.web')!.radius);
  });

  it('dissolves a part too small to be a cluster into the one around it', () => {
    const small = solarSystem(['p', 'p.q', 'p.q::x', 'p.q::y', 'p::z'], [], { ...options, minSize: 5 });
    expect(small.clusters.map((cluster) => cluster.id)).toEqual(['p']);
    expect(small.clusterOf.get('p.q::x')).toBe('p');
  });

  it('stops at the deepest level asked', () => {
    const shallow = solarSystem(ids, [], { ...options, maxLevels: 2 });
    expect(shallow.clusters.every((cluster) => cluster.depth <= 1)).toBe(true);
    expect(shallow.clusterOf.get('organism.core.a::f0')).toBe('organism.core');
  });

  it('brings sister clusters that use one another side by side', () => {
    const many = Array.from({ length: 10 }, (_, i) => `r.k${i}`);
    const everything = ['r', ...many, ...many.flatMap((k) => [0, 1, 2, 3].map((i) => `${k}::n${i}`))];
    const free = solarSystem(everything, [], options);
    const pulled = solarSystem(everything, [{ source: 'r.k1::n0', target: 'r.k8::n0', weight: 50 }], options);
    const apart = (layout: typeof free) => {
      const at = new Map(layout.clusters.map((cluster) => [cluster.id, cluster]));
      return distance(at.get('r.k1')!.center, at.get('r.k8')!.center);
    };
    expect(apart(pulled)).toBeLessThan(apart(free));
  });

  it('keeps the sub-clusters of the clusters set to a plane in that plane, the others following the general setting', () => {
    const many = Array.from({ length: 10 }, (_, i) => `r.k${i}`);
    const everything = ['r', ...many, ...many.flatMap((k) => [0, 1, 2, 3].map((i) => `${k}::n${i}`))];
    const flat = solarSystem(everything, [], { ...options, flat: false, flatOverrides: { r: true } });
    expect(flat.clusters.filter((cluster) => cluster.parent === 'r').every((cluster) => cluster.center.z === 0)).toBe(true);
  });

  it('copes with several top-level parts and with nothing', () => {
    const forest = solarSystem(['a', 'a.x', 'a.y', 'a.z', 'b', 'b.x', 'b.y', 'b.z', 'lone'], [], options);
    expect(forest.clusters.length).toBeGreaterThanOrEqual(3);
    expect(forest.clusterOf.get('lone')).toBeDefined();
    expect(solarSystem([], [], options).clusters.length).toBe(1);
  });

  describe('a cluster with a great many nodes of its own', () => {
    const nodes = Array.from({ length: 120 }, (_, i) => `r::n${i}`);
    const calls = nodes.slice(0, 60).map((source, i) => ({ source, target: nodes[60 + i], weight: 1 }));

    it('tells apart the nodes that use from the nodes that are used, as two sub-clusters', () => {
      const split = solarSystem(['r', ...nodes], calls, options);
      const byId = new Map(split.clusters.map((cluster) => [cluster.id, cluster]));
      expect(byId.get('r\u0000users')).toMatchObject({ parent: 'r', name: 'users' });
      expect(byId.get('r\u0000used')).toMatchObject({ parent: 'r', name: 'used' });
      expect(split.clusterOf.get('r::n0')).toBe('r\u0000users');
      expect(split.clusterOf.get('r::n119')).toBe('r\u0000used');
      expect(split.clusterOf.size).toBe(nodes.length + 1);
    });

    it('is left whole when one side is hardly there, or when there are few nodes', () => {
      const one = solarSystem(['r', ...nodes], [{ source: nodes[0], target: nodes[1], weight: 1 }], options);
      expect(one.clusters.map((cluster) => cluster.id)).toEqual(['r']);
      const few = solarSystem(['r', ...nodes.slice(0, 20)], calls, options);
      expect(few.clusters.map((cluster) => cluster.id)).toEqual(['r']);
    });
  });

  it('gives the same layout for the same input', () => {
    expect(solarSystem(ids, [], options)).toEqual(solarSystem(ids, [], options));
  });

  it('gives the nodes of a cluster more room with a bigger spacing', () => {
    const roomy = solarSystem(ids, [], { ...options, spacing: 2 });
    const radius = (system: typeof solar) => Math.max(...system.clusters.map((cluster) => cluster.radius));
    expect(radius(roomy)).toBeGreaterThan(radius(solar));
  });
});

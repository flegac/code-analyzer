import { describe, expect, it } from 'vitest';

import { type Sphere, closable, closedSpheres, holders, sphereKey, unreadable, drawOnly } from './detail-level';

const sphere = (radius: number, depth: number, x = 0): Sphere => ({ id: `${radius}`, parent: null, center: { x, y: 0, z: 0 }, radius, depth });
const project = sphere(100, 0);
const cluster = sphere(20, 1);
const sub = sphere(5, 2);
const spheres = closable([project, cluster, sub]);

describe('the detail shown of the clusters', () => {
  it('closes all but the whole project, and puts a node in the smallest sphere around it', () => {
    expect(spheres).toEqual([cluster, sub]);

    const found = holders([{ id: 'deep', x: 1, y: 0, z: 0 }, { id: 'own', x: 15, y: 0, z: 0 }, { id: 'out', x: 50, y: 0, z: 0 }], spheres);

    expect([found.get('deep'), found.get('own'), found.has('out')]).toEqual([sub, cluster, false]);
  });

  it('closes what is small on the screen, and opens it as the eye comes near', () => {
    const at = (z: number, before = new Set<string>()) => closedSpheres(spheres, { x: 0, y: 0, z }, 1000, before);

    expect(at(1000)).toEqual(new Set([cluster, sub]));
    expect(at(100)).toEqual(new Set([sub]));
    expect(at(25)).toEqual(new Set());
  });

  it('keeps its state between the two sizes', () => {
    // 2 * 20 * 1000 / 175 = 229 pixels
    const eye = { x: 0, y: 0, z: 175 };

    expect(closedSpheres([cluster], eye, 1000, new Set()).has(cluster)).toBe(false);
    // the same sphere drawn again, a little moved, is still known
    const moved = { ...cluster, center: { x: 1, y: 0, z: 0 } };
    expect(closedSpheres([moved], eye, 1000, new Set([sphereKey(cluster)])).has(moved)).toBe(true);
  });

  it('leaves out a node until its text can be read, and keeps it a little further away', () => {
    const node = [{ id: 'a', x: 0, y: 0, z: 0 }];
    // a line of 1 seen from z is 1000 / z pixels high
    const at = (z: number, before = new Set<string>()) => unreadable(node, { x: 0, y: 0, z }, 1000, 1, before).has('a');

    expect([at(100), at(200)]).toEqual([false, true]);
    // 6 pixels: drawn if it was, not if it was not
    expect([at(166), at(166, new Set(['a']))]).toEqual([false, true]);
  });
});

describe('drawOnly', () => {
  it('hides the built nodes left out, shows the others, and builds none', () => {
    const drawn: [string, boolean][] = [];
    const built = (id: string) => ({ id, meshes: { setDrawn: (on: boolean) => drawn.push([id, on]) } });
    drawOnly([built('near'), built('far'), { id: 'unbuilt', meshes: null }], (node) => node.id !== 'near');
    expect(drawn).toEqual([['near', true], ['far', false]]);
  });
});

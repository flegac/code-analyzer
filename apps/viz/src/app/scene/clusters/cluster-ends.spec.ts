import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { ClusterEnd } from './cluster-ends';
import { linkSpan } from '../links/link-span';

const axes = { right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) };

describe('ClusterEnd', () => {
  it('makes a link start and stop at the borders of the frames of two clusters', () => {
    const [a, b] = [new ClusterEnd('a'), new ClusterEnd('b')];
    a.place({ x: 0, y: 0, z: 0 }, 20, 10);
    b.place({ x: 100, y: 0, z: 0 }, 40, 30);
    const [from, to] = [new THREE.Vector3(), new THREE.Vector3()];
    linkSpan(a.node, b.node, axes, 1, from, to);
    expect([from.x, from.y]).toEqual([10, 0]);
    expect([to.x, to.y]).toEqual([80, 0]);
  });

  it('follows the frame when it moves or grows', () => {
    const [a, b] = [new ClusterEnd('a'), new ClusterEnd('b')];
    a.place({ x: 0, y: 0, z: 0 }, 20, 10);
    b.place({ x: 100, y: 0, z: 0 }, 20, 10);
    a.place({ x: 10, y: 0, z: 0 }, 60, 10);
    const [from, to] = [new THREE.Vector3(), new THREE.Vector3()];
    linkSpan(a.node, b.node, axes, 1, from, to);
    expect(from.x).toBe(40);
    expect(to.x).toBe(90);
  });
});

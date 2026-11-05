import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { GraphNode } from '../graph/graph-node';
import { LinkMarkers } from './link-markers';

const at = (id: string, x: number, card?: { width: number; height: number }): GraphNode => {
  const node = new GraphNode(id);
  node.x = x;
  node.y = 0;
  node.z = 0;
  node.write('radius', 1);
  if (card) node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => card };
  return node;
};

const camera = () => {
  const view = new THREE.PerspectiveCamera();
  view.position.set(0, 0, 100);
  view.lookAt(0, 0, 0);
  return view;
};

const positionOf = (mesh: THREE.InstancedMesh, index: number): THREE.Vector3 => new THREE.Vector3().setFromMatrixPosition((() => { const m = new THREE.Matrix4(); mesh.getMatrixAt(index, m); return m; })());

describe('LinkMarkers', () => {
  it('puts the arrowhead on the border of a card and the disc on the border of the one it leaves', () => {
    const markers = new LinkMarkers();
    markers.set([{ source: at('a', 0, { width: 10, height: 4 }), target: at('b', 100, { width: 20, height: 4 }), color: '#fff' }], 1, 0.5);
    markers.update(camera());
    const [arrows, discs] = markers.object.children as THREE.InstancedMesh[];
    expect(positionOf(discs, 0).x).toBeCloseTo(5 + 0.4 * 0.6, 1);
    // the cone is 1.4 long: its middle is 0.7 before the border of the target, at 90
    expect(positionOf(arrows, 0).x).toBeCloseTo(90 - 0.7, 1);
  });

  it('hides the markers of two nodes too close to hold them', () => {
    const markers = new LinkMarkers();
    markers.set([{ source: at('a', 0), target: at('b', 2), color: '#fff' }], 1, 0.5);
    markers.update(camera());
    const [arrows] = markers.object.children as THREE.InstancedMesh[];
    const matrix = new THREE.Matrix4();
    arrows.getMatrixAt(0, matrix);
    expect(matrix.determinant()).toBe(0);
  });
});

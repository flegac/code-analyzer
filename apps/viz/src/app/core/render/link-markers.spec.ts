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

const scaleOf = (mesh: THREE.InstancedMesh, index: number): number => new THREE.Vector3().setFromMatrixScale((() => { const m = new THREE.Matrix4(); mesh.getMatrixAt(index, m); return m; })()).x;

const directionOf = (mesh: THREE.InstancedMesh, index: number): THREE.Vector3 => {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(index, matrix);
  const rotation = new THREE.Quaternion();
  matrix.decompose(new THREE.Vector3(), rotation, new THREE.Vector3());
  return new THREE.Vector3(0, 1, 0).applyQuaternion(rotation);
};

const far = () => {
  const view = new THREE.PerspectiveCamera();
  view.position.set(0, 0, 1000);
  view.lookAt(0, 0, 0);
  return view;
};

describe('LinkMarkers', () => {
  it('keeps the disc at the source when the arrowhead is removed', () => {
    const markers = new LinkMarkers();
    markers.set([{ source: at('a', 0, { width: 10, height: 4 }), target: at('b', 100, { width: 20, height: 4 }), color: '#fff' }], 1, 0.5, false, undefined, false, true);
    markers.update(camera());
    const [arrows, discs] = markers.object.children as THREE.InstancedMesh[];
    expect(arrows.count).toBe(0);
    expect(discs.count).toBe(1);
    expect(positionOf(discs, 0).x).toBeCloseTo(5 + 0.4 * 0.6, 1);
  });

  it('draws no marker at all when both are switched off', () => {
    const markers = new LinkMarkers();
    markers.set([{ source: at('a', 0), target: at('b', 100), color: '#fff' }], 1, 0.5, false, undefined, false, false);
    markers.update(camera());
    for (const mesh of markers.object.children as THREE.InstancedMesh[]) expect(mesh.count).toBe(0);
  });

  it('puts the arrowhead on the border of a card and the disc on the border of the one it leaves', () => {
    const markers = new LinkMarkers();
    markers.set([{ source: at('a', 0, { width: 10, height: 4 }), target: at('b', 100, { width: 20, height: 4 }), color: '#fff' }], 1, 0.5);
    markers.update(camera());
    const [arrows, discs] = markers.object.children as THREE.InstancedMesh[];
    expect(positionOf(discs, 0).x).toBeCloseTo(5 + 0.4 * 0.6, 1);
    // the cone is 1.4 long: its middle is 0.7 before the border of the target, at 90
    expect(positionOf(arrows, 0).x).toBeCloseTo(90 - 0.7, 1);
  });

  it('puts a reversed arrow at the end the line leaves, pointing into the table it knows', () => {
    const markers = new LinkMarkers();
    markers.set([{ source: at('a', 0, { width: 10, height: 4 }), target: at('b', 100, { width: 20, height: 4 }), color: '#fff', flip: true }], 1, 0.5);
    markers.update(camera());
    const [arrows, discs] = markers.object.children as THREE.InstancedMesh[];
    // the tip of the cone is at the border of the source card, at 5, and it points back into it, against the line
    expect(positionOf(arrows, 0).x).toBeCloseTo(5.7, 1);
    expect(directionOf(arrows, 0).x).toBeCloseTo(-1, 3);
    // the disc marking the start of the relation has moved to the other card
    expect(positionOf(discs, 0).x).toBeCloseTo(90 - 0.4 * 0.6, 1);
  });

  it('points a curved arrow along the link, which meets the border square on', () => {
    const markers = new LinkMarkers();
    markers.set(
      [{ source: at('a', 0, { width: 10, height: 4 }), target: at('b', 100, { width: 20, height: 4 }), color: '#fff', route: { bend: 0, target: 0 } }],
      1,
      0.5,
      true,
    );
    markers.update(camera());
    const [arrows] = markers.object.children as THREE.InstancedMesh[];
    expect(directionOf(arrows, 0).x).toBeCloseTo(1, 3);
    expect(directionOf(arrows, 0).y).toBeCloseTo(0, 3);
  });

  it('points a reversed curved arrow back along the link', () => {
    const markers = new LinkMarkers();
    markers.set(
      [{ source: at('a', 0, { width: 10, height: 4 }), target: at('b', 100, { width: 20, height: 4 }), color: '#fff', flip: true, route: { bend: 0, target: 0 } }],
      1,
      0.5,
      true,
    );
    markers.update(camera());
    const [arrows] = markers.object.children as THREE.InstancedMesh[];
    expect(directionOf(arrows, 0).x).toBeCloseTo(-1, 3);
    expect(directionOf(arrows, 0).y).toBeCloseTo(0, 3);
  });

  it('follows a bent link instead of staying fixed to the card border', () => {
    const markers = new LinkMarkers();
    markers.set(
      [{ source: at('a', 0, { width: 10, height: 4 }), target: at('b', 100, { width: 20, height: 4 }), color: '#fff', route: { bend: 20, target: 20 } }],
      1,
      0.5,
      true,
    );
    markers.update(camera());
    const [arrows] = markers.object.children as THREE.InstancedMesh[];
    // the detour tilts the last stretch: the arrow tilts with it
    expect(directionOf(arrows, 0).x).toBeLessThan(0.9);
    expect(directionOf(arrows, 0).x).toBeGreaterThan(0);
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

  it('grows the arrowhead as the view is far out, so that it keeps its size on the screen', () => {
    const markers = new LinkMarkers();
    markers.set([{ source: at('a', 0), target: at('b', 100), color: '#fff' }], 1, 0.5);
    const view = far();
    markers.update(view, 400);
    const [arrows] = markers.object.children as THREE.InstancedMesh[];
    // the cone is 1.4 long: a scale of that many world units covers the ten screen pixels asked for
    const perPixel = (2 * Math.tan((view.fov * Math.PI) / 360) * 1000) / 400;
    expect(scaleOf(arrows, 0)).toBeGreaterThan(1);
    expect((scaleOf(arrows, 0) * 1.4) / perPixel).toBeCloseTo(10, 1);
  });
});

import * as THREE from 'three';

import type { GraphNode } from '../graph/graph-node';
import { borderDistance } from './card-border';

export interface MarkedLink {
  source: GraphNode;
  target: GraphNode;
  color: string;
}

const MAX_MARKERS = 20000;
/** Sizes in node radii. */
const ARROW_LENGTH = 1.4;
const ARROW_RADIUS = 0.55;
const DISC_RADIUS = 0.4;

const finite = (value: number): number => (Number.isFinite(value) ? value : 0);
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Tells which end of a link is which: a small disc where the link starts, an arrowhead where it ends. Both sit on the
 * border of what they join (the edge of a card, the surface of a node), so a link that reaches a card is seen to stop there
 * rather than to pass under it. All in two instanced meshes, so that thousands cost two draw calls.
 */
export class LinkMarkers {
  readonly object = new THREE.Group();
  private readonly arrows: THREE.InstancedMesh;
  private readonly discs: THREE.InstancedMesh;
  private links: readonly MarkedLink[] = [];
  private unit = 1;
  private readonly matrix = new THREE.Matrix4();
  private readonly rotation = new THREE.Quaternion();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly spot = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private readonly hidden = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor() {
    const material = () => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
    this.arrows = new THREE.InstancedMesh(new THREE.ConeGeometry(ARROW_RADIUS, ARROW_LENGTH, 10), material(), MAX_MARKERS);
    this.discs = new THREE.InstancedMesh(new THREE.SphereGeometry(DISC_RADIUS, 10, 6), material(), MAX_MARKERS);
    for (const mesh of [this.arrows, this.discs]) {
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.renderOrder = -1;
      this.object.add(mesh);
    }
  }

  /** Replaces the links marked; `unit` is the radius of a node, the size the markers are drawn at. */
  set(links: readonly MarkedLink[], unit: number, opacity: number): void {
    this.links = links.slice(0, MAX_MARKERS);
    this.unit = unit;
    const color = new THREE.Color();
    this.links.forEach(({ color: value }, index) => {
      color.set(value);
      this.arrows.setColorAt(index, color);
      this.discs.setColorAt(index, color);
    });
    for (const mesh of [this.arrows, this.discs]) {
      mesh.count = this.links.length;
      (mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(1, opacity + 0.4);
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  /** Puts the markers where the ends of the links are now, seen from `camera`. */
  update(camera: THREE.Camera): void {
    const { links, unit, matrix, rotation, right, up, from, to, direction, spot, scale } = this;
    if (links.length === 0) return;
    camera.updateMatrixWorld();
    matrix.extractRotation(camera.matrixWorld);
    right.setFromMatrixColumn(matrix, 0);
    up.setFromMatrixColumn(matrix, 1);

    links.forEach(({ source, target }, index) => {
      from.set(finite(source.x), finite(source.y), finite(source.z));
      to.set(finite(target.x), finite(target.y), finite(target.z));
      direction.subVectors(to, from);
      const length = direction.length();
      const leaving = this.reach(source, direction.normalize(), unit);
      const arriving = this.reach(target, direction.clone().negate(), unit);
      if (length < 1e-6 || leaving + arriving + ARROW_LENGTH * unit > length) {
        this.arrows.setMatrixAt(index, this.hidden);
        this.discs.setMatrixAt(index, this.hidden);
        return;
      }
      scale.setScalar(unit);
      rotation.setFromUnitVectors(UP, direction);
      spot.copy(to).addScaledVector(direction, -(arriving + (ARROW_LENGTH * unit) / 2));
      this.arrows.setMatrixAt(index, matrix.compose(spot, rotation, scale));
      spot.copy(from).addScaledVector(direction, leaving + DISC_RADIUS * unit * 0.6);
      this.discs.setMatrixAt(index, matrix.compose(spot, rotation, scale));
    });
    this.arrows.instanceMatrix.needsUpdate = true;
    this.discs.instanceMatrix.needsUpdate = true;
  }

  /** The distance from the middle of a node to its border along `direction`: the edge of a card, the radius of a plain node. */
  private reach(node: GraphNode, direction: THREE.Vector3, unit: number): number {
    const extent = node.meshes?.cardExtent?.();
    if (!extent) return node.read<number>('radius') ?? unit;
    return borderDistance(direction, this.right, this.up, extent.width / 2, extent.height / 2);
  }

  dispose(): void {
    for (const mesh of [this.arrows, this.discs]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
  }
}

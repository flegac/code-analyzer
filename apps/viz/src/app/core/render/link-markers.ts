import * as THREE from 'three';

import type { GraphNode } from '../graph/graph-node';
import type { Route } from './link-routing';
import { type CurveStyle, DEFAULT_CURVE, type ScreenAxes, headingOf, linkCurve } from './link-span';

export interface MarkedLink {
  source: GraphNode;
  target: GraphNode;
  color: string;
  route?: Route;
}

const MAX_MARKERS = 20000;
/** Sizes in node radii. */
const ARROW_LENGTH = 1.4;
const ARROW_RADIUS = 0.55;
const DISC_RADIUS = 0.4;

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Tells which end of a link is which: a small disc where the link starts, an arrowhead where it ends. Both sit on the
 * border of what they join (the edge of a card, the surface of a node), so a link that reaches a card is seen to stop there
 * rather than to pass under it, turned the way the link heads there (a curved link reaches a card across its side).
 * All in two instanced meshes, so that thousands cost two draw calls.
 */
export class LinkMarkers {
  readonly object = new THREE.Group();
  private readonly arrows: THREE.InstancedMesh;
  private readonly discs: THREE.InstancedMesh;
  private links: readonly MarkedLink[] = [];
  private unit = 1;
  private curved = false;
  private style: CurveStyle = DEFAULT_CURVE;
  private readonly curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
  private readonly matrix = new THREE.Matrix4();
  private readonly rotation = new THREE.Quaternion();
  private readonly axes: ScreenAxes = { right: new THREE.Vector3(), up: new THREE.Vector3() };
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

  /** Replaces the links marked, drawn `curved` or straight; `unit` is the radius of a node, the size the markers are drawn at. */
  set(links: readonly MarkedLink[], unit: number, opacity: number, curved = false, style: CurveStyle = DEFAULT_CURVE): void {
    this.links = links.slice(0, MAX_MARKERS);
    this.unit = unit;
    this.style = style;
    this.curved = curved;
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
    const { links, unit, matrix, rotation, curve, direction, spot, scale } = this;
    if (links.length === 0) return;
    const axes = screenAxes(camera, matrix, this.axes);

    links.forEach(({ source, target, route }, index) => {
      linkCurve(source, target, axes, unit, curve, this.curved, route?.bend ?? 0, route?.twist ?? 0, this.style);
      const { v0: from, v3: to } = curve;
      // a loop starts and ends close by: it is long enough all the same
      const length = source === target && this.curved ? Infinity : from.distanceTo(to);
      if (length < (ARROW_LENGTH + DISC_RADIUS) * unit) {
        this.arrows.setMatrixAt(index, this.hidden);
        this.discs.setMatrixAt(index, this.hidden);
        return;
      }
      scale.setScalar(unit);
      headingOf(curve, true, direction);
      rotation.setFromUnitVectors(UP, direction);
      spot.copy(to).addScaledVector(direction, -(ARROW_LENGTH * unit) / 2);
      this.arrows.setMatrixAt(index, matrix.compose(spot, rotation, scale));
      headingOf(curve, false, direction);
      rotation.setFromUnitVectors(UP, direction);
      spot.copy(from).addScaledVector(direction, DISC_RADIUS * unit * 0.6);
      this.discs.setMatrixAt(index, matrix.compose(spot, rotation, scale));
    });
    this.arrows.instanceMatrix.needsUpdate = true;
    this.discs.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const mesh of [this.arrows, this.discs]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
  }
}

/** The axes of the screen seen from `camera`, written into `axes`. */
export function screenAxes(camera: THREE.Camera, scratch: THREE.Matrix4, axes: ScreenAxes): ScreenAxes {
  camera.updateMatrixWorld();
  scratch.extractRotation(camera.matrixWorld);
  axes.right.setFromMatrixColumn(scratch, 0);
  axes.up.setFromMatrixColumn(scratch, 1);
  return axes;
}

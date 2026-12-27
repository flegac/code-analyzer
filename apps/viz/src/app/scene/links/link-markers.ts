import * as THREE from 'three';

import type { GraphNode } from '../../graph/model/graph-node';
import { MAX_ORTHO_POINTS, followPolyline, linkPolyline } from './link-orthogonal';
import type { Route } from './link-routing-model';
import { type CurveStyle, DEFAULT_CURVE, type ScreenAxes, headingOf, linkCurve } from './link-span';

export interface MarkedLink {
  source: GraphNode;
  target: GraphNode;
  color: string;
  route?: Route;
  /** The arrow belongs at the end the line leaves, against its way: a reversed vault relation. */
  flip?: boolean;
}

const MAX_MARKERS = 20000;
/** Sizes in node radii. */
const ARROW_LENGTH = 1.4;
const ARROW_RADIUS = 0.55;
const DISC_RADIUS = 0.4;
/** Least an arrowhead reaches on the screen, in pixels, so that it still tells the way when the view is far out. */
const MIN_ARROW_PX = 10;
/** Least the disc at the other end reaches on the screen, in pixels. */
const MIN_DISC_PX = 5;

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Tells which end of a link is which: a small disc where the link starts, an arrowhead where it ends. Both sit on the
 * border of what they join (the edge of a card, the surface of a node), so a link that reaches a card is seen to stop there
 * rather than to pass under it, turned the way the link heads there (a curved link reaches a card across its side).
 * A reversed vault relation carries its arrowhead the other way round, at the end the line leaves. All in two instanced
 * meshes, so that thousands cost two draw calls.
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
  private readonly points = Array.from({ length: MAX_ORTHO_POINTS }, () => new THREE.Vector3());
  private readonly held = Array.from({ length: MAX_ORTHO_POINTS }, () => new THREE.Vector3());
  private readonly matrix = new THREE.Matrix4();
  private readonly rotation = new THREE.Quaternion();
  private readonly axes: ScreenAxes = { right: new THREE.Vector3(), up: new THREE.Vector3() };
  private readonly direction = new THREE.Vector3();
  private readonly spot = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private readonly hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  private arrowsOn = true;
  private discsOn = true;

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
  set(links: readonly MarkedLink[], unit: number, opacity: number, curved = false, style: CurveStyle = DEFAULT_CURVE, arrows = true, discs = true): void {
    this.arrowsOn = arrows;
    this.discsOn = discs;
    this.arrows.count = 0;
    this.discs.count = 0;
    if (!arrows && !discs) {
      this.links = [];
      return;
    }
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
    for (const [mesh, on] of [[this.arrows, arrows], [this.discs, discs]] as const) {
      mesh.count = on ? this.links.length : 0;
      (mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(1, opacity + 0.4);
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  /** Puts the markers where the ends of the links are now, seen from `camera` on a view `height` pixels high. */
  update(camera: THREE.Camera, height = 0): void {
    if (!this.arrowsOn && !this.discsOn) return;
    const { links, unit, matrix, rotation, curve, direction, spot, scale, points, held } = this;
    if (links.length === 0) return;
    const axes = screenAxes(camera, matrix, this.axes);
    const rightAngled = this.curved && this.style.orthogonal;
    /** How many world units a screen pixel is at `point`: a marker is grown to keep its least size on the screen. */
    const perPixel = (point: THREE.Vector3): number => (height > 0 ? worldPerPixel(camera, point, height) : 0);

    links.forEach(({ source, target, route, flip }, index) => {
      let count = 0;
      // the points the markers follow: those of a link drawn in a tree, as long as its way is, else the buffer filled here
      let way: readonly THREE.Vector3[] = points;
      const gathered = this.curved ? route?.gathered?.points : undefined;
      if (gathered && gathered.length >= 2) {
        // a link of a tree: its ends are those of the way worked out for it
        way = gathered;
        count = gathered.length;
      } else if (rightAngled && source !== target) {
        // keep the bends from the routing, but put the arrow back on the card: the view may have turned since
        const fresh = linkPolyline(points, source, target, axes, unit, route?.shape);
        const routed = route?.points;
        if (routed?.length) {
          count = Math.min(followPolyline(points, fresh, routed, held), points.length);
          for (let at = 0; at < count; at++) points[at].copy(held[at]);
        } else count = fresh;
      } else {
        linkCurve(source, target, axes, unit, curve, this.curved, route?.bend ?? 0, route?.twist ?? 0, this.style, route?.slots, route?.side);
        points[0].copy(curve.v0);
        points[1].copy(curve.v3);
        count = 2;
      }
      const from = way[0];
      const to = way[count - 1];
      // a loop starts and ends close by: it is long enough all the same
      let length = source === target && this.curved ? Infinity : from.distanceTo(to);
      if (count > 2) {
        length = 0;
        for (let at = 0; at + 1 < count; at++) length += way[at].distanceTo(way[at + 1]);
      }
      // zoomed far out, the markers grow so that they keep a least size on the screen (never below the node's own scale)
      const arrowScale = Math.max(unit, (MIN_ARROW_PX * perPixel(flip ? from : to)) / ARROW_LENGTH);
      const discScale = Math.max(unit, (MIN_DISC_PX * perPixel(flip ? to : from)) / (2 * DISC_RADIUS));
      const room = (this.arrowsOn ? ARROW_LENGTH * arrowScale : 0) + (this.discsOn ? DISC_RADIUS * discScale : 0);
      if (length < room) {
        if (this.arrowsOn) this.arrows.setMatrixAt(index, this.hidden);
        if (this.discsOn) this.discs.setMatrixAt(index, this.hidden);
        return;
      }
      // a right-angled link heads along its last piece, a curved one along its handle at that end
      const heading = (end: boolean): void => {
        if (count <= 2 && !rightAngled && way === points) {
          headingOf(curve, end, direction);
          return;
        }
        const [a, b] = count > 2 ? (end ? [way[count - 2], way[count - 1]] : [way[0], way[1]]) : [from, to];
        direction.subVectors(b, a);
        if (direction.lengthSq() < 1e-12) direction.subVectors(to, from);
        direction.normalize();
      };
      // the link now meets the border square on: follow its own way there rather than the card's normal, so the arrow
      // keeps pointing along the line even when a detour bends it
      const arrowWay = (): void => {
        heading(flip ? false : true);
        if (flip) direction.negate();
      };
      // the arrow sits on the border of the table it points to, its tip on the border; reversed, it points back into
      // the table the line leaves, and the disc marking its start moves to the other end
      if (flip) {
        if (this.arrowsOn) {
          arrowWay();
          rotation.setFromUnitVectors(UP, direction);
          scale.setScalar(arrowScale);
          spot.copy(from).addScaledVector(direction, -(ARROW_LENGTH * arrowScale) / 2);
          this.arrows.setMatrixAt(index, matrix.compose(spot, rotation, scale));
        }
        if (this.discsOn) {
          heading(true);
          direction.negate();
          rotation.setFromUnitVectors(UP, direction);
          scale.setScalar(discScale);
          spot.copy(to).addScaledVector(direction, DISC_RADIUS * discScale * 0.6);
          this.discs.setMatrixAt(index, matrix.compose(spot, rotation, scale));
        }
        return;
      }
      if (this.arrowsOn) {
        scale.setScalar(arrowScale);
        arrowWay();
        rotation.setFromUnitVectors(UP, direction);
        spot.copy(to).addScaledVector(direction, -(ARROW_LENGTH * arrowScale) / 2);
        this.arrows.setMatrixAt(index, matrix.compose(spot, rotation, scale));
      }
      if (this.discsOn) {
        heading(false);
        rotation.setFromUnitVectors(UP, direction);
        scale.setScalar(discScale);
        spot.copy(from).addScaledVector(direction, DISC_RADIUS * discScale * 0.6);
        this.discs.setMatrixAt(index, matrix.compose(spot, rotation, scale));
      }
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

/** How many world units a pixel of a view `height` pixels high covers at `point`, seen from `camera`. */
export function worldPerPixel(camera: THREE.Camera, point: THREE.Vector3, height: number): number {
  if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
    const { fov } = camera as THREE.PerspectiveCamera;
    const distance = Math.max(1e-4, camera.position.distanceTo(point));
    return (2 * Math.tan((fov * Math.PI) / 360) * distance) / Math.max(1, height);
  }
  const { top, bottom, zoom } = camera as THREE.OrthographicCamera;
  return (top - bottom) / (Math.max(1e-6, zoom) * Math.max(1, height));
}

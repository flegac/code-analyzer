import { Injectable, effect, inject } from '@angular/core';
import * as THREE from 'three';

import { outerRadius } from '../../layout/clusters/spheres/sphere-systems';
import { GraphService } from '../../graph/services/graph.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';

const DEG_TO_RAD = Math.PI / 180;

interface OrbitControlsLike {
  target: THREE.Vector3;
  update(): void;
  addEventListener(type: 'change', listener: () => void): void;
  /** TrackballControls has these: a left drag rotates by default, a right one pans. */
  noRotate?: boolean;
  mouseButtons?: { LEFT: number; MIDDLE: number; RIGHT: number };
}

/** What the graph library writes under the view for the mouse controls. */
const FLAT_NAV_HINT = 'Left-click: move, Mouse-wheel/middle-click: zoom, Right-click: move';

/** Backing away stops when the whole scene would fit this many times over: far enough to see it all, not to lose it. */
const ZOOM_OUT_MARGIN = 1.4;
/** The same with the view kept on one cluster: what is around it stays off the screen. */
const BOUND_MARGIN = 1.2;


type Axis = 'x' | 'y' | 'z';

const AXIS_VIEWS: Record<Axis, { direction: THREE.Vector3; up: THREE.Vector3 }> = {
  x: { direction: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) },
  y: { direction: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, 1) },
  z: { direction: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0) },
};

@Injectable({ providedIn: 'root' })
export class CameraService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);

  readonly rotationSpeed = 3.5 * DEG_TO_RAD;
  private readonly target = new THREE.Vector3();

  constructor() {
    // the scene can be far bigger than the view the graph library allows for: let the camera back out as far as it takes
    effect(() => {
      const clusters = this.physics.solarClusters();
      const systems = this.physics.sphereSystems();
      if (!this.graphs.ready()) return;
      const reach = Math.max(
        0,
        ...clusters.map((cluster) => Math.hypot(cluster.center.x, cluster.center.y, cluster.center.z) + cluster.radius),
        ...systems.map((system) => Math.hypot(system.center.x, system.center.y, system.center.z) + outerRadius(system)),
      );
      this.reach(reach);
      this.sceneRadius = reach;
      this.keepInScreen();
      if (!this.listening) {
        this.listening = true;
        this.controls.addEventListener('change', this.keepInScreen);
      }
    });
    // a flat view has no depth to turn around: the left button moves the view, as the right one does
    effect(() => {
      const flat = this.physics.flatView();
      if (!this.graphs.ready()) return;
      const controls = this.controls;
      if (controls.noRotate !== undefined) controls.noRotate = flat;
      if (controls.mouseButtons) controls.mouseButtons.LEFT = flat ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
      const hint = this.graphs.graph.renderer().domElement.parentElement?.querySelector<HTMLElement>('.scene-nav-info');
      if (hint) {
        if (this.navHint === null) this.navHint = hint.textContent;
        hint.textContent = flat ? FLAT_NAV_HINT : this.navHint;
      }
    });
  }

  private sceneRadius = 0;
  private bound: { center: { x: number; y: number; z: number }; radius: number } | null = null;
  private listening = false;
  private navHint: string | null = null;

  /** Keeps the view on this sphere: no backing away to what is around it; null gives the whole scene back. */
  limit(sphere: { center: { x: number; y: number; z: number }; radius: number } | null): void {
    this.bound = sphere;
  }

  /**
   * Keeps the scene on the screen while the camera is moved: the point looked at cannot leave the scene, and the camera
   * cannot back away further than where the whole scene is seen with some room round it. Zooming in is free.
   */
  private readonly keepInScreen = (): void => {
    const radius = this.bound?.radius ?? this.sceneRadius;
    if (radius <= 0 || !this.graphs.ready()) return;
    const camera = this.camera as THREE.PerspectiveCamera;
    const target = this.controls.target;
    const middle = new THREE.Vector3().copy(this.bound?.center ?? { x: 0, y: 0, z: 0 });
    const off = target.clone().sub(middle);
    if (off.length() > radius) {
      const shift = off.clone().setLength(radius).sub(off);
      target.add(shift);
      camera.position.add(shift);
    }
    const away = camera.position.clone().sub(target);
    const farthest = this.distanceToFit(radius) * (this.bound ? BOUND_MARGIN : ZOOM_OUT_MARGIN);
    if (away.length() > farthest) camera.position.copy(target).add(away.setLength(farthest));
    this.target.copy(target);
  };

  /** How far the camera must be for a sphere of `radius` to just fit the view. */
  private distanceToFit(radius: number, padding = 1.08): number {
    const camera = this.camera as THREE.PerspectiveCamera;
    const vertical = THREE.MathUtils.degToRad(camera.fov / 2);
    const horizontal = Math.atan(Math.tan(vertical) * camera.aspect);
    return (radius * padding) / Math.sin(Math.min(vertical, horizontal));
  }

  get position(): THREE.Vector3 {
    return this.camera.position;
  }

  private get camera(): THREE.Camera {
    return this.graphs.graph.camera();
  }

  private get controls(): OrbitControlsLike {
    return this.graphs.graph.controls() as OrbitControlsLike;
  }

  zoomToFit(durationMs = 25): void {
    this.graphs.graph.zoomToFit(durationMs);
    this.focusOn({ x: 0, y: 0, z: 0 });
  }

  focusOn({ x, y, z }: { x: number; y: number; z: number }): void {
    const camera = this.camera;
    this.target.set(x, y, z);

    const front = this.front();
    const right = new THREE.Vector3().crossVectors(front, camera.up).normalize();
    camera.up.copy(new THREE.Vector3().crossVectors(right, front).normalize());
    camera.lookAt(this.target);

    this.controls.target.copy(this.target);
    this.controls.update();
  }

  /** Lets the camera see, and back away to, a scene reaching `radius` from the origin. */
  reach(radius: number): void {
    if (!Number.isFinite(radius)) return;
    const camera = this.camera as THREE.PerspectiveCamera;
    const far = Math.max(camera.far, radius * 20);
    if (far !== camera.far) {
      camera.far = far;
      camera.updateProjectionMatrix();
    }
    const controls = this.controls as OrbitControlsLike & { maxDistance?: number };
    if (typeof controls.maxDistance === 'number') controls.maxDistance = Math.max(controls.maxDistance, radius * 12);
  }

  /** Backs the camera away, or brings it closer, along the way it looks, until the sphere just fits in the view. */
  fitSphere({ x, y, z }: { x: number; y: number; z: number }, radius: number, padding = 1.08): void {
    this.approach({ x, y, z }, this.distanceToFit(radius, padding));
  }

  /** Backs the camera away, or brings it closer, until a rectangle facing the screen (`width` by `height`) just fits the view. */
  fitBox({ x, y, z }: { x: number; y: number; z: number }, width: number, height: number, padding = 1.08): void {
    const camera = this.camera as THREE.PerspectiveCamera;
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    this.approach({ x, y, z }, (Math.max(height / 2, width / 2 / camera.aspect) * padding) / tan);
  }

  /** Moves the target to `point` and the camera with it, keeping the view as it is: rotating then goes around `point`. */
  follow({ x, y, z }: { x: number; y: number; z: number }): void {
    const shift = new THREE.Vector3(x, y, z).sub(this.target);
    if (shift.lengthSq() === 0) return;
    this.target.add(shift);
    this.camera.position.add(shift);
    this.controls.target.copy(this.target);
    this.controls.update();
  }

  /** Makes `point` the one the camera turns around, the view staying as it is. */
  pivotOn(point: { x: number; y: number; z: number }): void {
    this.follow(point);
  }

  /** Aims at `point` from where the camera is, at `distance` from it. */
  approach({ x, y, z }: { x: number; y: number; z: number }, distance: number): void {
    // a new framing is not held by the limit of the one left; the next one is set with what is then drawn
    this.bound = null;
    const direction = new THREE.Vector3().subVectors(this.camera.position, this.target);
    if (direction.lengthSq() === 0) direction.set(0, 0, 1);
    this.target.set(x, y, z);
    this.camera.position.copy(this.target).add(direction.normalize().multiplyScalar(distance));
    this.camera.lookAt(this.target);
    this.controls.target.copy(this.target);
    this.controls.update();
  }

  rotateX(angle: number): void {
    const right = new THREE.Vector3().crossVectors(this.front(), this.camera.up.clone().normalize()).normalize();
    this.rotateAround(right, angle);
  }

  rotateY(angle: number): void {
    this.rotateAround(this.camera.up.clone().normalize(), angle);
  }

  rotateZ(angle: number): void {
    this.rotateAround(this.front(), angle);
  }

  /** Re-aims the camera at the target; call once per frame after rotations. */
  lookAtTarget(): void {
    this.camera.lookAt(this.target);
    this.controls.update();
  }

  /** Looks at the origin along the z axis with y up: the plane the clusters are drawn in faces the screen, whatever the camera was doing. */
  faceScreen(): void {
    const camera = this.camera;
    const { direction, up } = AXIS_VIEWS.z;
    const distance = Math.max(camera.position.distanceTo(this.target), 1);
    this.target.set(0, 0, 0);
    camera.position.copy(direction).multiplyScalar(distance);
    camera.up.copy(up);
    camera.lookAt(this.target);
    this.controls.target.copy(this.target);
    this.controls.update();
  }

  alignFrontToAxis(axis: Axis, delayMs = 250): void {
    setTimeout(() => {
      const camera = this.camera;
      const { direction, up } = AXIS_VIEWS[axis];
      const distance = camera.position.distanceTo(this.target);

      camera.position.copy(this.target.clone().sub(direction.clone().multiplyScalar(distance)));
      camera.up.copy(up);
      camera.lookAt(this.target);

      this.controls.target.copy(this.target);
      this.controls.update();
    }, delayMs);
  }

  private front(): THREE.Vector3 {
    return new THREE.Vector3().subVectors(this.target, this.camera.position).normalize();
  }

  private rotateAround(axis: THREE.Vector3, angle: number): void {
    const camera = this.camera;
    const rotation = new THREE.Quaternion().setFromAxisAngle(axis, angle);
    const offset = new THREE.Vector3().subVectors(camera.position, this.target).applyQuaternion(rotation);
    camera.position.copy(this.target).add(offset);
    camera.up.applyQuaternion(rotation);
  }
}

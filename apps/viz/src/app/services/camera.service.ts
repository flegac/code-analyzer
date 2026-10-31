import { Injectable, inject } from '@angular/core';
import * as THREE from 'three';

import { GraphService } from './graph.service';

const DEG_TO_RAD = Math.PI / 180;

interface OrbitControlsLike {
  target: THREE.Vector3;
  update(): void;
}

type Axis = 'x' | 'y' | 'z';

const AXIS_VIEWS: Record<Axis, { direction: THREE.Vector3; up: THREE.Vector3 }> = {
  x: { direction: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) },
  y: { direction: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, 1) },
  z: { direction: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0) },
};

@Injectable({ providedIn: 'root' })
export class CameraService {
  private readonly graphs = inject(GraphService);

  readonly rotationSpeed = 3.5 * DEG_TO_RAD;
  private readonly target = new THREE.Vector3();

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

  /** Moves the target to `point` and the camera with it, keeping the view as it is: rotating then goes around `point`. */
  follow({ x, y, z }: { x: number; y: number; z: number }): void {
    const shift = new THREE.Vector3(x, y, z).sub(this.target);
    if (shift.lengthSq() === 0) return;
    this.target.add(shift);
    this.camera.position.add(shift);
    this.controls.target.copy(this.target);
    this.controls.update();
  }

  /** Aims at `point` from where the camera is, at `distance` from it. */
  approach({ x, y, z }: { x: number; y: number; z: number }, distance: number): void {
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

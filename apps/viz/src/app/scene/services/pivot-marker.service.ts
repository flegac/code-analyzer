import { Injectable, inject } from '@angular/core';
import * as THREE from 'three';

import { GraphService } from '../../graph/services/graph.service';
import { NavigationService } from './navigation.service';

/** Size of the marker, as a share of the distance to the camera: it keeps the same size on the screen. */
const SIZE = 0.028;
const RING_SEGMENTS = 40;
const AXES = [
  { direction: new THREE.Vector3(1, 0, 0), color: 0xff6b6b },
  { direction: new THREE.Vector3(0, 1, 0), color: 0x7be07b },
  { direction: new THREE.Vector3(0, 0, 1), color: 0x6ba6ff },
];

const overlay = (color: number) => new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true });

function crosshair(): THREE.Group {
  const group = new THREE.Group();
  for (const { direction, color } of AXES) {
    const geometry = new THREE.BufferGeometry().setFromPoints([direction.clone().multiplyScalar(-1), direction]);
    group.add(new THREE.Line(geometry, overlay(color)));
  }
  return group;
}

function ring(): THREE.Line {
  const points = Array.from({ length: RING_SEGMENTS + 1 }, (_, index) => {
    const angle = (index / RING_SEGMENTS) * Math.PI * 2;
    return new THREE.Vector3(Math.cos(angle), Math.sin(angle), 0).multiplyScalar(0.7);
  });
  return new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), overlay(0xffffff));
}

/** Draws the point the camera turns around, always on top and always the same size, as Blender does. */
@Injectable({ providedIn: 'root' })
export class PivotMarkerService {
  private readonly graphs = inject(GraphService);
  private readonly navigation = inject(NavigationService);

  /** Puts the marker in the scene; returns a function taking it out. */
  start(): () => void {
    const graph = this.graphs.graph;
    const marker = new THREE.Group();
    const faceScreen = ring();
    marker.add(crosshair(), faceScreen);
    for (const object of marker.children) object.renderOrder = 1000;
    faceScreen.renderOrder = 1000;
    graph.scene().add(marker);

    let frame = 0;
    const follow = () => {
      const camera = graph.camera();
      const target = (graph.controls() as { target: THREE.Vector3 }).target;
      marker.visible = this.navigation.pivotVisible();
      marker.position.copy(target);
      marker.scale.setScalar(camera.position.distanceTo(target) * SIZE);
      faceScreen.quaternion.copy(camera.quaternion);
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => {
      cancelAnimationFrame(frame);
      graph.scene().remove(marker);
    };
  }
}

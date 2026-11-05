import { Injectable, effect, inject, untracked } from '@angular/core';
import * as THREE from 'three';

import { ProjectFrames } from '../core/render/project-frames';
import { GraphService } from './graph.service';
import { PhysicsService } from './physics.service';

/** Draws a frame and a caption around each sub-project when the graph has several. */
@Injectable({ providedIn: 'root' })
export class ProjectFrameService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private frames: ProjectFrames | null = null;

  constructor() {
    effect(() => {
      this.physics.blocks();
      untracked(() => this.draw());
    });
  }

  /** Adds the frames to the scene; returns a function removing them. */
  start(): () => void {
    const frames = new ProjectFrames();
    this.frames = frames;
    this.graphs.graph.scene().add(frames.group);
    this.draw();

    return () => {
      this.graphs.graph.scene().remove(frames.group);
      frames.clear();
      this.frames = null;
    };
  }

  private draw(): void {
    const camera = this.graphs.ready() ? (this.graphs.graph.camera() as THREE.PerspectiveCamera) : null;
    if (camera) this.frames?.scaleCaptions(2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    this.frames?.show(this.physics.blocks());
  }
}

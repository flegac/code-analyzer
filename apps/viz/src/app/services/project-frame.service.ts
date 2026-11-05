import { Injectable, effect, inject, untracked } from '@angular/core';
import { CameraService } from './camera.service';
import { ProjectFrames } from '../core/render/project-frames';
import { GraphService } from './graph.service';
import { PhysicsService } from './physics.service';

/** Draws a frame and a caption around each sub-project when the graph has several; a click on a caption brings the project into view. */
@Injectable({ providedIn: 'root' })
export class ProjectFrameService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly camera = inject(CameraService);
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

  /** Brings the block whose caption is under the pointer into view. True when there is one. */
  pickCaption(pointer: { x: number; y: number }): boolean {
    if (!this.frames || !this.graphs.ready()) return false;
    const block = this.frames.captionAt(pointer, this.graphs.graph.camera());
    if (!block) return false;
    this.camera.faceScreen();
    this.camera.fitBox(block.center, block.width, block.height);
    return true;
  }

  private draw(): void {
    this.frames?.show(this.physics.blocks());
  }
}

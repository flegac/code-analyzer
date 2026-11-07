import { Injectable, effect, inject, untracked } from '@angular/core';
import type * as THREE from 'three';
import { facing, turned } from '../core/layout/block-facing';
import { ActionService } from './actions.service';
import { ProjectFrames } from '../core/render/project-frames';
import { IsolationService } from './isolation.service';
import { GraphService } from './graph.service';
import { PhysicsService } from './physics.service';

/**
 * Draws a frame and a caption around each sub-project when the graph has several; a click on a caption brings the project
 * into view. The blocks are billboards: as the camera turns, each one turns round its middle to face it, its content with it.
 */
@Injectable({ providedIn: 'root' })
export class ProjectFrameService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly actions = inject(ActionService);
  private readonly isolation = inject(IsolationService);
  private frames: ProjectFrames | null = null;

  constructor() {
    effect(() => {
      this.physics.blocks();
      this.isolation.view();
      untracked(() => this.draw());
    });
  }

  /** Adds the frames to the scene; returns a function removing them. */
  start(): () => void {
    const frames = new ProjectFrames();
    this.frames = frames;
    this.graphs.graph.scene().add(frames.group);
    this.draw();
    const controls = this.graphs.graph.controls() as unknown as THREE.EventDispatcher<{ change: object }>;
    const face = (): void => this.face();
    controls.addEventListener('change', face);

    return () => {
      controls.removeEventListener('change', face);
      this.graphs.graph.scene().remove(frames.group);
      frames.clear();
      this.frames = null;
    };
  }

  /** Brings the block whose caption is under the pointer into view. True when there is one. */
  pickCaption(pointer: { x: number; y: number }): boolean {
    const id = this.captionAt(pointer);
    if (id === null) return false;
    this.actions.run('project.focus', { kind: 'project', id });
    return true;
  }

  /** The project whose caption is under the pointer, if any. */
  captionAt(pointer: { x: number; y: number }): string | null {
    if (!this.frames || !this.graphs.ready()) return null;
    return this.frames.captionAt(pointer, this.graphs.graph.camera())?.id ?? null;
  }

  private draw(): void {
    const alone = this.isolation.project;
    this.frames?.show(alone === null ? this.physics.blocks() : this.physics.blocks().filter((block) => block.id === alone));
    this.face();
  }

  /** Turns every block, frame and nodes, to face the camera. */
  private face(): void {
    const blocks = this.physics.blocks();
    if (!this.frames || blocks.length === 0 || !this.graphs.ready()) return;
    const camera = this.graphs.graph.camera();
    const turns = new Map(blocks.map((block) => [block.id, facing(block.center, camera.position, camera.up)] as const));
    this.frames.face(turns);
    const centers = new Map(blocks.map((block) => [block.id, block.center] as const));
    for (const node of this.graphs.nodes()) {
      const project = node.read<string>('project');
      const center = project === null ? undefined : centers.get(project);
      const home = this.physics.homes.get(node.id);
      const turn = project === null ? undefined : turns.get(project);
      if (!center || !home || !turn) continue;
      const at = turned(home, center, turn);
      node.x = at.x;
      node.y = at.y;
      node.z = at.z;
    }
    this.graphs.moved();
  }
}

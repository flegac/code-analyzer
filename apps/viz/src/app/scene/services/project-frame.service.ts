import { Injectable, effect, inject, untracked } from '@angular/core';
import { ActionService } from '../../shell/services/actions.service';
import { CameraService } from './camera.service';
import { ClusterLevelsService } from '../../layout/clusters/services/cluster-levels.service';
import { ProjectFrames, inBoxColors, inLayerColors } from '../clusters/project-frames';
import { IsolationService } from '../../layout/clusters/services/isolation.service';
import { GraphService } from '../../graph/services/graph.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';

/** Draws a frame and a caption around each sub-project when the graph has several; a click on a caption brings the project into view. */
@Injectable({ providedIn: 'root' })
export class ProjectFrameService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly actions = inject(ActionService);
  private readonly isolation = inject(IsolationService);
  private readonly levels = inject(ClusterLevelsService);
  private readonly camera = inject(CameraService);
  private frames: ProjectFrames | null = null;

  constructor() {
    effect(() => {
      this.physics.blocks();
      this.physics.languageBoxes();
      this.physics.config().layout;
      this.isolation.view();
      this.levels.framedProject();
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
    const id = this.captionAt(pointer);
    if (id === null) return this.fitLanguageAt(pointer);
    this.actions.run('project.focus', { kind: 'project', id });
    return true;
  }

  /** Brings the language box whose caption is under the pointer into view. True when there is one. */
  private fitLanguageAt(pointer: { x: number; y: number }): boolean {
    if (!this.frames || !this.graphs.ready()) return false;
    const box = this.frames.languageCaptionAt(pointer, this.graphs.graph.camera());
    if (!box) return false;
    this.camera.faceScreen();
    this.camera.fitBox(box.center, box.width, box.height);
    return true;
  }

  /** The project whose caption is under the pointer, if any. */
  captionAt(pointer: { x: number; y: number }): string | null {
    if (!this.frames || !this.graphs.ready()) return null;
    return this.frames.captionAt(pointer, this.graphs.graph.camera())?.id ?? null;
  }

  private draw(): void {
    // with a cluster looked at, only what holds it is drawn: its sub-project at the outermost level, else no frame
    const framed = this.levels.framedProject();
    const alone = framed !== undefined ? (framed ?? '') : this.isolation.project;
    const blocks = alone === null ? this.physics.blocks() : this.physics.blocks().filter((block) => block.id === alone);
    // the boxes of a Data Vault are its layers, those of a data model its schemas: each wears the colour of the arrows
    // leaving it for another box. A schema's colour comes from all the schemas, not those shown: it stays the same alone
    const layout = this.physics.config().layout;
    const colored = layout === 'vault' ? inLayerColors(blocks) : layout === 'tables' ? inBoxColors(this.physics.blocks()).filter((block) => blocks.some((shown) => shown.id === block.id)) : blocks;
    this.frames?.show(colored, alone === null ? this.physics.languageBoxes() : []);
  }
}

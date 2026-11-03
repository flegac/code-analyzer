import * as THREE from 'three';

import type { GraphNode } from '../graph/graph-node';
import type { VisualService } from '../../services/visual.service';
import { Billboard } from './billboard';
import { TextSprite } from './text-sprite';

export class NodeMeshModel {
  readonly group = new THREE.Group();
  private readonly billboard: Billboard | null;
  private readonly text: TextSprite | null;

  constructor(node: GraphNode, visual: VisualService, cameraPosition: THREE.Vector3) {
    // a folder or file that is the envelope of what it holds is drawn by its cluster, not as a node
    const enveloped = node.read('envelope') === true;
    this.billboard = !enveloped && visual.visibleMesh(node) ? new Billboard(node, cameraPosition) : null;
    this.text = !enveloped && visual.visibleText(node) ? new TextSprite(node, visual) : null;

    for (const part of [this.billboard, this.text]) if (part) this.group.add(part.mesh);
    node.meshes = this;
  }

  /** Shows or hides the label only; the node stays. */
  setLabelVisible(visible: boolean): void {
    if (this.text) this.text.mesh.visible = visible;
  }

  /** Size of the label in the scene, `null` when the node has none. */
  labelSize(): { width: number; height: number } | null {
    return this.text ? { width: this.text.mesh.scale.x, height: this.text.mesh.scale.y } : null;
  }

  recolor(color: string): void {
    this.billboard?.colorize(color);
  }

  resize(radius: number): void {
    this.billboard?.resize(radius);
    this.text?.resize(1);
  }
}

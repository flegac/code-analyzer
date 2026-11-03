import * as THREE from 'three';

import type { GraphNode, NodeMeshes } from '../graph/graph-node';
import type { NodeAppearance } from './node-appearance';
import { Billboard } from './billboard';
import { TextSprite } from './text-sprite';

export class NodeMeshModel implements NodeMeshes {
  readonly group = new THREE.Group();
  private readonly billboard: Billboard | null;
  private readonly text: TextSprite | null;

  constructor(node: GraphNode, visual: NodeAppearance, cameraPosition: THREE.Vector3) {
    this.billboard = visual.visibleMesh(node) ? new Billboard(node, cameraPosition) : null;
    this.text = visual.visibleText(node) ? new TextSprite(node, visual) : null;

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

import * as THREE from 'three';

import type { GraphNode, NodeMeshes } from '../graph/graph-node';
import type { NodeAppearance } from './node-appearance';
import { Billboard } from './billboard';
import { ClassCard } from './class-card';
import { TextSprite } from './text-sprite';

export class NodeMeshModel implements NodeMeshes {
  readonly group = new THREE.Group();
  private readonly billboard: Billboard | null;
  private readonly text: TextSprite | null;
  private readonly card: ClassCard | null;

  constructor(node: GraphNode, visual: NodeAppearance, cameraPosition: THREE.Vector3) {
    // the data of a cluster gathered as a class is drawn as a card, not as a node with a label
    const gathered = node.read('kind') === 'model';
    this.card = gathered ? new ClassCard(node, visual) : null;
    this.billboard = !gathered && visual.visibleMesh(node) ? new Billboard(node, cameraPosition) : null;
    this.text = !gathered && visual.visibleText(node) ? new TextSprite(node, visual) : null;

    for (const part of [this.card, this.billboard, this.text]) if (part) this.group.add(part.mesh);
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
    this.card?.recolor(color);
  }

  resize(radius: number): void {
    this.billboard?.resize(radius);
    this.card?.resize();
    this.text?.resize(1);
  }
}

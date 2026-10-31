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
    this.billboard = visual.visibleMesh(node) ? new Billboard(node, cameraPosition) : null;
    this.text = visual.visibleText(node) ? new TextSprite(node, visual) : null;

    for (const part of [this.billboard, this.text]) if (part) this.group.add(part.mesh);
    node.meshes = this;
  }

  recolor(color: string): void {
    this.billboard?.colorize(color);
  }

  resize(radius: number): void {
    this.billboard?.resize(radius);
    this.text?.resize(1);
  }
}

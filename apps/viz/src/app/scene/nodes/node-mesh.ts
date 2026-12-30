import * as THREE from 'three';

import type { GraphNode, NodeMeshes } from '../../graph/model/graph-node';
import type { NodeAppearance } from './node-appearance';
import { Billboard } from '../labels/billboard';
import { ClassCard } from './class-card';
import { TextSprite } from '../labels/text-sprite';

/** A layer neither the camera nor the pointer looks at. */
const HIDDEN_LAYER = 1;

export class NodeMeshModel implements NodeMeshes {
  readonly group = new THREE.Group();
  private readonly billboard: Billboard | null;
  private readonly text: TextSprite | null;
  private readonly card: ClassCard | null;
  private labelFactor = 1;

  constructor(node: GraphNode, visual: NodeAppearance, cameraPosition: THREE.Vector3) {
    // what is gathered as a class is drawn as a card, not as a node with a label
    const gathered = node.read('stereotype') !== null || node.read('card') === 'line';
    this.card = gathered ? new ClassCard(node, visual) : null;
    this.billboard = !gathered && visual.visibleMesh(node) ? new Billboard(node, cameraPosition) : null;
    this.text = !gathered && visual.visibleText(node) ? new TextSprite(node, visual) : null;

    for (const part of [this.card, this.billboard, this.text]) if (part) this.group.add(part.mesh);
    // built again for a new style: what was hidden stays hidden
    const before = node.meshes;
    node.meshes = this;
    this.setZoom(node.read<number>('zoom') ?? 1);
    if (before instanceof NodeMeshModel && !before.group.visible) this.setDrawn(false);
    // built again when it comes back into view (a sphere opening): it takes its colour at once
    const color = node.read<string>('color');
    if (color !== null) this.recolor(color);
  }

  setDrawn(drawn: boolean): void {
    if (drawn === this.group.visible) return;
    this.group.visible = drawn;
    // the pointer looks through hidden objects too: they are moved off the layer it tests
    this.group.traverse((part) => part.layers.set(drawn ? 0 : HIDDEN_LAYER));
  }

  setZoom(zoom: number): void {
    this.group.scale.setScalar(zoom);
  }

  /** Shows or hides the label only; the node stays. */
  setLabelVisible(visible: boolean): void {
    this.text?.setVisible(visible);
  }

  /** Size of the label in the scene, `null` when the node has none. */
  labelSize(): { width: number; height: number } | null {
    return this.text?.size() ?? null;
  }

  emphasizeLabel(factor: number): void {
    if (factor === this.labelFactor) return;
    this.labelFactor = factor;
    this.text?.resize(factor);
  }

  recolor(color: string): void {
    this.billboard?.colorize(color);
    this.card?.recolor(color);
    this.text?.recolor(color);
  }

  cardExtent(): { width: number; height: number } | null {
    return this.card?.extent() ?? null;
  }

  rowOffset(member: string): number | null {
    return this.card?.rowOffset(member) ?? null;
  }

  /** Opens or closes the card when the ray is on its button. */
  toggle(raycaster: THREE.Raycaster): boolean {
    const hit = this.card ? raycaster.intersectObject(this.card.mesh)[0] : undefined;
    return hit?.uv ? this.card!.toggleAt(hit.uv.x, hit.uv.y) : false;
  }

  /** The member of the card under the ray, when the node is a card. */
  pick(raycaster: THREE.Raycaster): string | null {
    if (!this.card) return null;
    const hit = raycaster.intersectObject(this.card.mesh)[0];
    return hit?.uv ? this.card.memberAt(hit.uv.y) : null;
  }

  resize(radius: number): void {
    this.billboard?.resize(radius);
    this.card?.resize();
    this.text?.resize(this.labelFactor);
  }
}

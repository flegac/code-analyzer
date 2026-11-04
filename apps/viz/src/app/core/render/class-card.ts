import * as THREE from 'three';

import { CARD_LINES, CARD_LINE_IN_RADII, NAME_SEPARATOR } from '../graph/data-class';
import type { GraphNode, NodeMeshes } from '../graph/graph-node';
import type { NodeAppearance } from './node-appearance';
import { LABEL_RENDER_ORDER } from './text-sprite';

const FONT_PX = 15;
const LINE_PX = 22;
const PAD_PX = 12;
const PIXEL_RATIO = 2;
const DEFAULT_COLOR = '#2ecc71';

/**
 * A virtual class drawn as a card: the name of the cluster on top, the data it holds listed below, like the class the data
 * would make. A sprite, so that it always faces the camera; the links of the data end at its middle.
 */
export class ClassCard implements NodeMeshes {
  readonly mesh: THREE.Sprite;
  private readonly material: THREE.SpriteMaterial;
  private aspect = 1;
  private lines = 1;

  constructor(
    private readonly node: GraphNode,
    private readonly appearance: NodeAppearance,
  ) {
    this.material = new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false });
    this.mesh = new THREE.Sprite(this.material);
    this.mesh.renderOrder = LABEL_RENDER_ORDER - 1;
    this.draw(DEFAULT_COLOR);
    this.resize();
  }

  /** The card is part of the node: only the labels of the operations come and go with the label settings. */
  setLabelVisible(): void {}

  labelSize(): null {
    return null;
  }

  recolor(color: string): void {
    this.draw(color);
  }

  resize(): void {
    const height = this.lines * CARD_LINE_IN_RADII * this.appearance.expectedRadius();
    this.mesh.scale.set(height * this.aspect, height, 1);
  }

  private draw(color: string): void {
    const title = this.node.read<string>('title') ?? this.node.id;
    const names = (this.node.read<string>('dataNames') ?? '').split(NAME_SEPARATOR).filter((name) => name !== '');
    const total = this.node.read<number>('members') ?? names.length;
    const shown = names.slice(0, CARD_LINES);
    const rows = [...shown, ...(total > shown.length ? [`… ${total - shown.length} more`] : [])];

    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D canvas context unavailable');
    const bold = `600 ${FONT_PX}px ui-monospace, Menlo, Consolas, monospace`;
    const plain = `${FONT_PX}px ui-monospace, Menlo, Consolas, monospace`;
    context.font = bold;
    const widest = Math.max(context.measureText(title).width, ...rows.map((row) => (context.font = plain, context.measureText(row).width)));
    const width = Math.ceil(widest + 2 * PAD_PX);
    const height = LINE_PX * (rows.length + 1) + PAD_PX;

    canvas.width = width * PIXEL_RATIO;
    canvas.height = height * PIXEL_RATIO;
    context.scale(PIXEL_RATIO, PIXEL_RATIO);
    context.fillStyle = 'rgba(24, 28, 38, 0.92)';
    context.strokeStyle = color;
    context.lineWidth = 2;
    context.beginPath();
    context.roundRect(1, 1, width - 2, height - 2, 6);
    context.fill();
    context.stroke();
    context.fillStyle = color;
    context.beginPath();
    context.roundRect(1, 1, width - 2, LINE_PX + 4, [6, 6, 0, 0]);
    context.fill();

    context.textBaseline = 'middle';
    context.font = bold;
    context.fillStyle = '#0d1117';
    context.fillText(title, PAD_PX, LINE_PX / 2 + 3);
    context.font = plain;
    context.fillStyle = '#e6edf3';
    rows.forEach((row, index) => context.fillText(row, PAD_PX, LINE_PX * (index + 1) + LINE_PX / 2 + 6));

    this.material.map?.dispose();
    this.material.map = new THREE.CanvasTexture(canvas);
    this.material.needsUpdate = true;
    this.aspect = width / height;
    this.lines = rows.length + 1;
    this.resize();
  }
}

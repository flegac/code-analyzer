import * as THREE from 'three';

import type { GraphNode } from '../graph/graph-node';
import type { NodeAppearance } from './node-appearance';

/** After everything the nodes and links are drawn with; the area labels come next. */
export const LABEL_RENDER_ORDER = 900;

/** The kinds that hold others: their name is drawn as a chip, bigger than the other labels. */
const CONTAINER_KINDS: ReadonlySet<string> = new Set(['package', 'module']);
const CONTAINER_SCALE = 1.6;
const CHIP_PAD = 8;
const CHIP_BACKGROUND = 'rgba(14, 18, 32, 0.88)';
const CHIP_BORDER = 'rgba(190, 205, 255, 0.85)';

/** Node label rendered once on a canvas and displayed as a sprite. */
export class TextSprite {
  readonly mesh: THREE.Sprite;
  private readonly aspect: number;
  private readonly baseSize: number;
  private readonly emphasis: number;

  constructor(
    node: GraphNode,
    private readonly visual: NodeAppearance,
  ) {
    this.baseSize = visual.textSize(node);
    this.emphasis = CONTAINER_KINDS.has(node.read<string>('kind') ?? '') ? CONTAINER_SCALE : 1;
    const { sprite, aspect } = this.createSprite(node);
    this.mesh = sprite;
    this.aspect = aspect;

    const offset = visual.visibleMesh(node) ? visual.config().mesh.scaling : 0;
    this.mesh.position.set(0, offset, 10);
    this.resize(1);
  }

  setVisible(visible: boolean): void {
    this.mesh.visible = visible;
  }

  /** Size of the label in the scene. */
  size(): { width: number; height: number } {
    return { width: this.mesh.scale.x, height: this.mesh.scale.y };
  }

  resize(size: number): void {
    const { mesh, text } = this.visual.config();
    const scale = size * this.emphasis * mesh.scaling * text.scaling * this.baseSize * 100;
    this.mesh.scale.set(this.aspect * scale, scale, 1);
  }

  private createSprite(node: GraphNode): { sprite: THREE.Sprite; aspect: number } {
    const label = this.visual.textFormatter(node.id.split('.'));
    const { fontSize, fontFamily, padding, textColor, textOffsetY } = this.visual.config().text;

    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D canvas context unavailable');

    const chip = this.emphasis > 1;
    const font = `${chip ? 'bold ' : ''}${fontSize}px ${fontFamily}`;
    context.font = font;
    const margin = chip ? CHIP_PAD : 0;
    const width = Math.max(1, Math.ceil(context.measureText(label).width)) + 2 * margin;
    const height = fontSize + 2 * padding + 2 * margin;

    // resizing a canvas resets its context state
    canvas.width = width;
    canvas.height = height;
    if (chip) {
      context.fillStyle = CHIP_BACKGROUND;
      context.strokeStyle = CHIP_BORDER;
      context.lineWidth = 2;
      context.beginPath();
      context.roundRect(1, 1, width - 2, height - 2, height / 3);
      context.fill();
      context.stroke();
    }
    context.font = font;
    context.fillStyle = chip ? '#ffffff' : textColor;
    context.textBaseline = 'top';
    context.fillText(label, margin, margin + (chip ? padding : 0));

    // drawn over the nodes: a label is read, so a node in front of it must not hide it
    const material = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthTest: false, depthWrite: false });
    const sprite = new THREE.Sprite(material);
    sprite.renderOrder = LABEL_RENDER_ORDER;
    sprite.position.set(0, textOffsetY, 1);
    return { sprite, aspect: width / height };
  }
}

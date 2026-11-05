import * as THREE from 'three';

import { CARD_LINES, CARD_LINE_IN_RADII, CARD_PX, NAME_SEPARATOR, cardPixels } from '../graph/data-class';
import type { GraphNode, NodeMeshes } from '../graph/graph-node';
import type { NodeAppearance } from './node-appearance';
import { LABEL_RENDER_ORDER } from './text-sprite';

const FONT_PX = 15;
const PIXEL_RATIO = 2;
const DEFAULT_COLOR = '#2ecc71';
/** What a card of a cluster is, told apart at a glance: the header of the data is green, the one of the operations orange. */
const ROLE_COLORS: Readonly<Record<string, string>> = { data: '#2ecc71', service: '#f39c12' };
const MONO = 'ui-monospace, Menlo, Consolas, monospace';

/** The rows of one section of a card: the names it lists, then a row counting the others. */
function rowsOf(node: GraphNode, names: string, total: string): string[] {
  const listed = (node.read<string>(names) ?? '').split(NAME_SEPARATOR).filter((name) => name !== '');
  const count = node.read<number>(total) ?? listed.length;
  const shown = listed.slice(0, CARD_LINES);
  return [...shown, ...(count > shown.length ? [`… ${count - shown.length} more`] : [])];
}

/**
 * A class drawn as a card, like UML: the name on top (with what it is, `«struct»`, above it), then the sections it
 * has: the data it holds, the operations it offers. A sprite, so that it always faces the camera; the links end at its middle.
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
    const kind = this.node.read<string>('stereotype');
    const stereotype = kind ? `«${kind}»` : null;
    const sections = [rowsOf(this.node, 'dataNames', 'members'), rowsOf(this.node, 'operationNames', 'operations')].filter((rows) => rows.length > 0);

    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D canvas context unavailable');
    const bold = `600 ${FONT_PX}px ${MONO}`;
    const plain = `${FONT_PX}px ${MONO}`;
    const small = `italic ${FONT_PX - 3}px ${MONO}`;
    const measure = (font: string, text: string) => ((context.font = font), context.measureText(text).width);
    const widest = Math.max(measure(bold, title), stereotype ? measure(small, stereotype) : 0, ...sections.flat().map((row) => measure(plain, row)));
    const { width, height } = cardPixels(widest / CARD_PX.char, sections.map((rows) => rows.length), stereotype !== null);
    const header = CARD_PX.line + 4 + (stereotype ? CARD_PX.stereotype : 0);

    canvas.width = width * PIXEL_RATIO;
    canvas.height = height * PIXEL_RATIO;
    context.scale(PIXEL_RATIO, PIXEL_RATIO);
    context.fillStyle = 'rgba(24, 28, 38, 0.92)';
    context.strokeStyle = color;
    context.lineWidth = 2;
    context.setLineDash(kind === 'service' ? [6, 3] : []);
    context.beginPath();
    context.roundRect(1, 1, width - 2, height - 2, 6);
    context.fill();
    context.stroke();
    context.setLineDash([]);
    context.fillStyle = (kind && ROLE_COLORS[kind]) || color;
    context.beginPath();
    context.roundRect(1, 1, width - 2, header, [6, 6, 0, 0]);
    context.fill();

    context.textBaseline = 'middle';
    context.fillStyle = '#0d1117';
    let y = 3;
    if (stereotype) {
      context.font = small;
      context.fillText(stereotype, CARD_PX.pad, y + CARD_PX.stereotype / 2);
      y += CARD_PX.stereotype;
    }
    context.font = bold;
    context.fillText(title, CARD_PX.pad, y + CARD_PX.line / 2);

    y = header;
    context.font = plain;
    for (const rows of sections) {
      context.strokeStyle = color;
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(1, y + 0.5);
      context.lineTo(width - 1, y + 0.5);
      context.stroke();
      context.fillStyle = '#e6edf3';
      rows.forEach((row, index) => context.fillText(row, CARD_PX.pad, y + CARD_PX.section / 2 + index * CARD_PX.line + CARD_PX.line / 2));
      y += rows.length * CARD_PX.line + CARD_PX.section;
    }

    this.material.map?.dispose();
    this.material.map = new THREE.CanvasTexture(canvas);
    this.material.needsUpdate = true;
    this.aspect = width / height;
    this.lines = height / CARD_PX.line;
    this.resize();
  }
}

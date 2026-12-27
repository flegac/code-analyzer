import chroma from 'chroma-js';
import * as THREE from 'three';

import type { LanguageBox, ProjectBlock } from '../../layout/clusters/operations/project-block';
import { layerOfBlock, vaultLayerColor } from '../../graph/model/vault';
import { boxColors } from '../nodes/attribute-colors';

type Framed = Pick<ProjectBlock, 'center' | 'width' | 'height' | 'caption'>;

export interface Palette {
  frame: string;
  band: string;
  fill: number;
  order: number;
}

const BLOCK_PALETTE: Palette = { frame: '#4f8cff', band: '#1b2a4a', fill: 0.05, order: 0 };
const LANGUAGE_PALETTE: Palette = { frame: '#c792ea', band: '#2f2147', fill: 0.03, order: -2 };

/** The boxes of a data model (its schemas), each in a colour of its own: the colour its links to the other boxes wear. */
export const inBoxColors = (blocks: readonly ProjectBlock[]): ProjectBlock[] => {
  const colors = boxColors(blocks.map((block) => block.id));
  return blocks.map((block) => ({ ...block, color: colors.get(block.id) }));
};

/** The palette of a vault cluster: the colour of what it holds, with a darker band for its title. */
export const framePalette = (color: string): Palette => ({ ...BLOCK_PALETTE, frame: color, band: chroma(color).darken(3).hex() });

/**
 * The blocks of a Data Vault, each in the colour of its layer: the colour its arrows wear towards the other layers.
 * It is given at drawing time, not by the placement, so that a placement kept from before the palette changed is not
 * drawn in the old colours.
 */
export const inLayerColors = (blocks: readonly ProjectBlock[]): ProjectBlock[] =>
  blocks.map((block) => {
    const color = vaultLayerColor(layerOfBlock(block.id));
    return color === null ? block : { ...block, color };
  });

const LABEL_RENDER_ORDER = 1000;
/** Pixels of the texture of a caption per line of text, and the most it is wide. */
const LINE_PX = 64;
const MAX_TEXTURE_PX = 4096;
const FONT = 'system-ui, sans-serif';

/** The caption of a block drawn on a canvas, to the size of its band. */
function captionTexture(block: Framed, palette: Palette): THREE.CanvasTexture {
  const { lines, lineHeight, band } = block.caption;
  const scale = Math.min(LINE_PX / lineHeight, MAX_TEXTURE_PX / block.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(block.width * scale);
  canvas.height = Math.ceil(band * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas context unavailable');
  context.fillStyle = palette.band;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = palette.frame;
  context.fillRect(0, canvas.height - 2, canvas.width, 2);

  const font = lineHeight * scale * 0.8;
  const pad = lineHeight * scale * 0.6;
  context.font = `700 ${font}px ${FONT}`;
  context.textBaseline = 'middle';
  context.fillStyle = '#ffffff';
  lines.forEach((line, index) => {
    const width = context.measureText(line).width;
    const room = canvas.width - 2 * pad;
    const y = pad / 2 + (index + 0.5) * lineHeight * scale * 1.25;
    context.save();
    context.translate(pad, y);
    // a line wider than the block is condensed rather than cut
    if (width > room) context.scale(room / width, 1);
    context.fillText(line, 0, 0);
    context.restore();
  });
  return new THREE.CanvasTexture(canvas);
}

/** The sub-projects as the blocks of an architecture drawing: a faint rectangle, its border and a band with its caption on top. */
export class ProjectFrames {
  readonly group = new THREE.Group();
  private readonly captions = new Map<THREE.Object3D, ProjectBlock>();
  private readonly languageCaptions = new Map<THREE.Object3D, LanguageBox>();
  private readonly raycaster = new THREE.Raycaster();

  show(blocks: readonly ProjectBlock[], languages: readonly LanguageBox[] = []): void {
    this.clear();
    for (const box of languages) {
      const frame = this.frameOf(box, LANGUAGE_PALETTE);
      this.languageCaptions.set(frame.children[2], box);
      this.group.add(frame);
    }
    for (const block of blocks) {
      const frame = this.frameOf(block, block.color ? framePalette(block.color) : BLOCK_PALETTE);
      this.captions.set(frame.children[2], block);
      this.group.add(frame);
    }
  }

  /** The block whose caption is under the pointer (in normalised screen coordinates), if any. */
  captionAt(pointer: { x: number; y: number }, camera: THREE.Camera): ProjectBlock | null {
    this.raycaster.setFromCamera(new THREE.Vector2(pointer.x, pointer.y), camera);
    const [hit] = this.raycaster.intersectObjects([...this.captions.keys()], false);
    return hit ? (this.captions.get(hit.object) ?? null) : null;
  }

  /** The language box whose caption is under the pointer (in normalised screen coordinates), if any. */
  languageCaptionAt(pointer: { x: number; y: number }, camera: THREE.Camera): LanguageBox | null {
    this.raycaster.setFromCamera(new THREE.Vector2(pointer.x, pointer.y), camera);
    const [hit] = this.raycaster.intersectObjects([...this.languageCaptions.keys()], false);
    return hit ? (this.languageCaptions.get(hit.object) ?? null) : null;
  }

  clear(): void {
    this.captions.clear();
    this.languageCaptions.clear();
    this.group.traverse((child) => {
      if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
        const material = child.material as THREE.MeshBasicMaterial;
        material.map?.dispose();
        child.geometry?.dispose();
        material.dispose();
      }
    });
    this.group.clear();
  }

  private frameOf(block: Framed, palette: Palette): THREE.Group {
    const frame = new THREE.Group();
    frame.position.set(block.center.x, block.center.y, block.center.z);
    const halfWidth = block.width / 2;
    const halfHeight = block.height / 2;

    const fill = new THREE.Mesh(
      new THREE.PlaneGeometry(block.width, block.height),
      new THREE.MeshBasicMaterial({ color: palette.frame, transparent: true, opacity: palette.fill, depthWrite: false, side: THREE.DoubleSide }),
    );
    fill.renderOrder = palette.order - 1;

    const corners = [[-halfWidth, -halfHeight], [halfWidth, -halfHeight], [halfWidth, halfHeight], [-halfWidth, halfHeight]];
    const border = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(corners.map(([x, y]) => new THREE.Vector3(x, y, 0))),
      new THREE.LineBasicMaterial({ color: palette.frame, transparent: true, opacity: 0.7, depthWrite: false }),
    );
    border.renderOrder = palette.order - 1;

    const caption = new THREE.Mesh(
      new THREE.PlaneGeometry(block.width, block.caption.band),
      new THREE.MeshBasicMaterial({ map: captionTexture(block, palette), transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide }),
    );
    caption.position.set(0, halfHeight - block.caption.band / 2, 0);
    caption.renderOrder = LABEL_RENDER_ORDER + palette.order;

    frame.add(fill, border, caption);
    return frame;
  }
}

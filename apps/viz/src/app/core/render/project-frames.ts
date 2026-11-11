import * as THREE from 'three';

import type { LanguageBox, ProjectBlock } from '../cluster/project-block';
import { faceSpan } from './frame-span';

type Framed = Pick<ProjectBlock, 'center' | 'width' | 'height' | 'caption'>;

/** A frame that turns to the camera: the parts are unit shapes sized every frame to the box as the camera sees it. */
interface Oriented {
  group: THREE.Group;
  fill: THREE.Object3D;
  border: THREE.Object3D;
  caption: THREE.Object3D;
  block: Framed;
  depth: number;
}

interface Palette {
  frame: string;
  band: string;
  fill: number;
  order: number;
}

const BLOCK_PALETTE: Palette = { frame: '#4f8cff', band: '#1b2a4a', fill: 0.05, order: 0 };
const LANGUAGE_PALETTE: Palette = { frame: '#c792ea', band: '#2f2147', fill: 0.03, order: -2 };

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
  private readonly oriented: Oriented[] = [];
  private readonly captions = new Map<THREE.Object3D, ProjectBlock>();
  private readonly languageCaptions = new Map<THREE.Object3D, LanguageBox>();
  private readonly raycaster = new THREE.Raycaster();

  show(blocks: readonly ProjectBlock[], languages: readonly LanguageBox[] = []): void {
    this.clear();
    for (const box of languages) {
      const depth = Math.max(0, ...blocks.filter((block) => block.languages[0] === box.language).map((block) => block.depth));
      const frame = this.frameOf(box, LANGUAGE_PALETTE, depth);
      this.languageCaptions.set(frame.caption, box);
    }
    for (const block of blocks) {
      const frame = this.frameOf(block, BLOCK_PALETTE, block.depth);
      this.captions.set(frame.caption, block);
    }
  }

  /** Turns every frame to the camera and sizes it to hold its content as the camera sees it. */
  orient(camera: THREE.Camera): void {
    for (const { group, fill, border, caption, block, depth } of this.oriented) {
      const band = block.caption.band;
      const { width, height } = faceSpan(camera.quaternion, { width: block.width, height: block.height - band, depth }, block.width);
      group.quaternion.copy(camera.quaternion);
      fill.position.set(0, band / 2, 0);
      border.position.copy(fill.position);
      fill.scale.set(width, height + band, 1);
      border.scale.copy(fill.scale);
      caption.position.set(0, (height + band) / 2, 0);
      caption.scale.set(width / block.width, 1, 1);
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
    this.oriented.length = 0;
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

  private frameOf(block: Framed, palette: Palette, depth: number): Oriented {
    const group = new THREE.Group();
    // the group stands in the middle of the rendering, below the band of the caption
    group.position.set(block.center.x, block.center.y - block.caption.band / 2, block.center.z);

    const fill = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ color: palette.frame, transparent: true, opacity: palette.fill, depthWrite: false, side: THREE.DoubleSide }),
    );
    fill.renderOrder = palette.order - 1;

    const corners = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    const border = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(corners.map(([x, y]) => new THREE.Vector3(x, y, 0))),
      new THREE.LineBasicMaterial({ color: palette.frame, transparent: true, opacity: 0.7, depthWrite: false }),
    );
    border.renderOrder = palette.order - 1;

    const caption = new THREE.Mesh(
      new THREE.PlaneGeometry(block.width, block.caption.band),
      new THREE.MeshBasicMaterial({ map: captionTexture(block, palette), transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide }),
    );
    caption.renderOrder = LABEL_RENDER_ORDER + palette.order;

    group.add(fill, border, caption);
    this.group.add(group);
    const entry = { group, fill, border, caption, block, depth };
    this.oriented.push(entry);
    return entry;
  }
}

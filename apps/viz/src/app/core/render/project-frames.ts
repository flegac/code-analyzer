import * as THREE from 'three';

import type { ProjectBlock } from '../cluster/project-block';

const FRAME_COLOR = '#4f8cff';
const BAND_COLOR = '#1b2a4a';
const FILL_OPACITY = 0.05;
const LABEL_RENDER_ORDER = 1000;
/** Pixels of the texture of a caption per line of text, and the most it is wide. */
const LINE_PX = 64;
const MAX_TEXTURE_PX = 4096;
const FONT = 'system-ui, sans-serif';

/** The caption of a block drawn on a canvas, to the size of its band. */
function captionTexture(block: ProjectBlock): THREE.CanvasTexture {
  const { lines, lineHeight, band } = block.caption;
  const scale = Math.min(LINE_PX / lineHeight, MAX_TEXTURE_PX / block.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(block.width * scale);
  canvas.height = Math.ceil(band * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas context unavailable');
  context.fillStyle = BAND_COLOR;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = FRAME_COLOR;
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
  private readonly frames = new Map<string, THREE.Group>();
  private readonly raycaster = new THREE.Raycaster();

  show(blocks: readonly ProjectBlock[]): void {
    this.clear();
    for (const block of blocks) {
      const frame = this.frameOf(block);
      this.frames.set(block.id, frame);
      this.group.add(frame);
    }
  }

  /** Turns each frame, so that its front is the one given. */
  face(turns: ReadonlyMap<string, THREE.Quaternion>): void {
    for (const [id, frame] of this.frames) {
      const turn = turns.get(id);
      if (turn) frame.quaternion.copy(turn);
    }
  }

  /** The block whose caption is under the pointer (in normalised screen coordinates), if any. */
  captionAt(pointer: { x: number; y: number }, camera: THREE.Camera): ProjectBlock | null {
    this.raycaster.setFromCamera(new THREE.Vector2(pointer.x, pointer.y), camera);
    const [hit] = this.raycaster.intersectObjects([...this.captions.keys()], false);
    return hit ? (this.captions.get(hit.object) ?? null) : null;
  }

  clear(): void {
    this.captions.clear();
    this.frames.clear();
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

  private frameOf(block: ProjectBlock): THREE.Group {
    const frame = new THREE.Group();
    frame.position.set(block.center.x, block.center.y, block.center.z);
    const halfWidth = block.width / 2;
    const halfHeight = block.height / 2;

    const fill = new THREE.Mesh(
      new THREE.PlaneGeometry(block.width, block.height),
      new THREE.MeshBasicMaterial({ color: FRAME_COLOR, transparent: true, opacity: FILL_OPACITY, depthWrite: false, side: THREE.DoubleSide }),
    );
    fill.renderOrder = -1;

    const corners = [[-halfWidth, -halfHeight], [halfWidth, -halfHeight], [halfWidth, halfHeight], [-halfWidth, halfHeight]];
    const border = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(corners.map(([x, y]) => new THREE.Vector3(x, y, 0))),
      new THREE.LineBasicMaterial({ color: FRAME_COLOR, transparent: true, opacity: 0.7, depthWrite: false }),
    );
    border.renderOrder = -1;

    const caption = new THREE.Mesh(
      new THREE.PlaneGeometry(block.width, block.caption.band),
      new THREE.MeshBasicMaterial({ map: captionTexture(block), transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide }),
    );
    caption.position.set(0, halfHeight - block.caption.band / 2, 0);
    caption.renderOrder = LABEL_RENDER_ORDER;
    this.captions.set(caption, block);

    frame.add(fill, border, caption);
    return frame;
  }
}

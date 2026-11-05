import * as THREE from 'three';

import type { ProjectBlock } from '../cluster/project-block';
import { pillTexture } from './pill-label';

const FRAME_COLOR = '#4f8cff';
const DEFAULT_VIEW_HEIGHT = 0.93;
const LABEL_FONT_PX = 64;
/** Height of a label on the screen, as a share of the screen. */
const LABEL_SCREEN_SHARE = 0.05;
const FILL_OPACITY = 0.05;
const LABEL_RENDER_ORDER = 1000;

/** What the frame of a block says: its name, its languages and its size. */
export const blockCaption = (block: ProjectBlock): string =>
  [block.label, block.languages.slice(0, 2).join(' + '), `${block.nodeCount} nodes`].filter((part) => part !== '').join(' · ');

/** The sub-projects as the blocks of an architecture drawing: a faint rectangle, its border and its caption. */
export class ProjectFrames {
  readonly group = new THREE.Group();
  private viewHeight = DEFAULT_VIEW_HEIGHT;

  /** Sizes the captions for the camera: they keep their height on the screen. `viewHeight` is 2·tan(fov/2). */
  scaleCaptions(viewHeight: number): void {
    this.viewHeight = viewHeight;
    const height = LABEL_SCREEN_SHARE * viewHeight;
    this.group.traverse((child) => {
      if (child instanceof THREE.Sprite) child.scale.set(height * (child.userData['aspect'] as number), height, 1);
    });
  }

  show(blocks: readonly ProjectBlock[]): void {
    this.clear();
    for (const block of blocks) this.group.add(frameOf(block));
    this.scaleCaptions(this.viewHeight);
  }

  clear(): void {
    this.group.traverse((child) => {
      if (child instanceof THREE.Sprite) child.material.map?.dispose();
      if (child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.Sprite) {
        child.geometry?.dispose();
        (child.material as THREE.Material).dispose();
      }
    });
    this.group.clear();
  }
}

function frameOf(block: ProjectBlock): THREE.Group {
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

  const { texture, aspect } = pillTexture(blockCaption(block), { fill: '#1b2a4a', stroke: FRAME_COLOR, text: '#ffffff', fontPx: LABEL_FONT_PX });
  const caption = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false }));
  caption.userData['aspect'] = aspect;
  caption.center.set(0, 1);
  caption.position.set(-halfWidth, halfHeight, 0);
  caption.renderOrder = LABEL_RENDER_ORDER;

  frame.add(fill, border, caption);
  return frame;
}

import * as THREE from 'three';

import type { AreaLabel } from './label-layout';

const FONT_PX = 14;
const PADDING_PX = 6;
const RENDER_ORDER = 1000;

interface CachedText {
  aspect: number;
  texture: THREE.CanvasTexture;
}

/** Sprites naming the crowded areas of the graph; they keep the same size on screen whatever the distance. */
export class AreaLabelLayer {
  readonly group = new THREE.Group();
  private readonly textures = new Map<string, CachedText>();
  private readonly shown: THREE.Sprite[] = [];
  private readonly free: THREE.Sprite[] = [];

  /** Places one sprite per label; `pixel(distance)` gives the world size of one screen pixel at that distance. */
  update(areas: readonly AreaLabel[], camera: THREE.Camera, pixel: (distance: number) => number): void {
    for (const sprite of this.shown) {
      sprite.visible = false;
      this.free.push(sprite);
    }
    this.shown.length = 0;

    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    const used = new Set<string>();
    for (const area of areas) {
      used.add(area.text);
      const { aspect, texture } = this.textureFor(area.text);
      const sprite = this.free.pop() ?? this.createSprite();
      const material = sprite.material as THREE.SpriteMaterial;
      material.map = texture;
      material.needsUpdate = true;

      const position = new THREE.Vector3(area.world.x, area.world.y, area.world.z);
      const scale = pixel(camera.position.distanceTo(position));
      sprite.position.copy(position).addScaledVector(up, -area.dy * scale);
      const height = (FONT_PX + 2 * PADDING_PX) * scale;
      sprite.scale.set(aspect * height, height, 1);
      sprite.visible = true;
      this.shown.push(sprite);
    }
    this.forgetUnused(used);
  }

  clear(): void {
    this.update([], new THREE.PerspectiveCamera(), () => 1);
  }

  dispose(): void {
    for (const { texture } of this.textures.values()) texture.dispose();
    this.textures.clear();
    for (const sprite of [...this.shown, ...this.free]) (sprite.material as THREE.SpriteMaterial).dispose();
    this.group.clear();
  }

  private createSprite(): THREE.Sprite {
    const material = new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false });
    const sprite = new THREE.Sprite(material);
    sprite.renderOrder = RENDER_ORDER;
    this.group.add(sprite);
    return sprite;
  }

  private textureFor(text: string): CachedText {
    const known = this.textures.get(text);
    if (known) return known;

    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D canvas context unavailable');
    const font = `600 ${FONT_PX}px Arial`;
    context.font = font;
    const width = Math.ceil(context.measureText(text).width) + 2 * PADDING_PX;
    const height = FONT_PX + 2 * PADDING_PX;
    canvas.width = width;
    canvas.height = height;

    context.fillStyle = 'rgba(20, 22, 28, 0.78)';
    context.beginPath();
    context.roundRect(0, 0, width, height, height / 2);
    context.fill();
    context.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    context.lineWidth = 1;
    context.stroke();
    context.font = font;
    context.fillStyle = '#ffffff';
    context.textBaseline = 'middle';
    context.fillText(text, PADDING_PX, height / 2 + 1);

    const texture = new THREE.CanvasTexture(canvas);
    const entry = { aspect: width / height, texture };
    this.textures.set(text, entry);
    return entry;
  }

  /** Textures of labels no longer needed are released, keeping a few spares for the camera's next move. */
  private forgetUnused(used: ReadonlySet<string>): void {
    const MAX_CACHED = 64;
    if (this.textures.size <= MAX_CACHED) return;
    for (const [text, entry] of this.textures) {
      if (used.has(text)) continue;
      entry.texture.dispose();
      this.textures.delete(text);
    }
  }
}

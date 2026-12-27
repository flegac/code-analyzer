import * as THREE from 'three';

import type { Point } from '../../layout/clusters/operations/cluster-bounds';

/** One button: `−` opens the full cluster again, `+` shows its hub or link as a single card. */
export interface ClusterToggle {
  cluster: string;
  sign: '+' | '−';
  center: Point;
  /** Height of the button in the scene. */
  size: number;
}

const RENDER_ORDER = 1200;

/** The `+` of a folded card: inside its title band, on the right, as a smaller version of the cluster button. */
export function cardToggle(
  cluster: string,
  node: { x: number; y: number; z: number },
  extent: { width: number; height: number },
  header: number,
  unit: number,
): ClusterToggle {
  const size = Math.max(0.8 * unit, Math.min(2 * unit, 0.9 * header));
  return {
    cluster,
    sign: '+',
    center: { x: node.x + extent.width / 2 - 0.75 * size, y: node.y + extent.height / 2 - header / 2, z: node.z },
    size,
  };
}

/** A small square button, drawn once for `+` and once for `−`. */
function textureOf(sign: '+' | '−'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas context unavailable');
  context.beginPath();
  context.roundRect(2, 2, 60, 60, 14);
  context.fillStyle = 'rgba(14, 18, 32, 0.92)';
  context.fill();
  context.lineWidth = 3;
  context.strokeStyle = 'rgba(220, 230, 255, 0.9)';
  context.stroke();
  context.font = '700 46px system-ui, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#ffffff';
  context.fillText(sign, 32, sign === '−' ? 30 : 34);
  return new THREE.CanvasTexture(canvas);
}

/** The buttons over the vault clusters, kept apart from the frames and the cards they belong to. */
export class ClusterToggles {
  readonly group = new THREE.Group();
  private readonly textures = { '+': textureOf('+'), '−': textureOf('−') };
  private readonly shown = new Map<string, THREE.Sprite>();
  private readonly raycaster = new THREE.Raycaster();

  update(entries: readonly ClusterToggle[]): void {
    const wanted = new Set(entries.map((entry) => entry.cluster));
    for (const [cluster, sprite] of this.shown) {
      if (wanted.has(cluster)) continue;
      this.group.remove(sprite);
      (sprite.material as THREE.SpriteMaterial).dispose();
      this.shown.delete(cluster);
    }
    for (const entry of entries) {
      const sprite = this.shown.get(entry.cluster) ?? this.create();
      const material = sprite.material as THREE.SpriteMaterial;
      if (material.map !== this.textures[entry.sign]) {
        material.map = this.textures[entry.sign];
        material.needsUpdate = true;
      }
      sprite.position.set(entry.center.x, entry.center.y, entry.center.z);
      sprite.scale.set(entry.size, entry.size, 1);
      this.shown.set(entry.cluster, sprite);
    }
  }

  /** The cluster whose button is under the pointer (in normalised device coordinates), if any. */
  pick(pointer: { x: number; y: number }, camera: THREE.Camera): string | null {
    if (this.shown.size === 0) return null;
    this.raycaster.setFromCamera(new THREE.Vector2(pointer.x, pointer.y), camera);
    const [hit] = this.raycaster.intersectObjects([...this.shown.values()], false);
    return hit ? ([...this.shown].find(([, sprite]) => sprite === hit.object)?.[0] ?? null) : null;
  }

  clear(): void {
    for (const sprite of this.shown.values()) {
      this.group.remove(sprite);
      (sprite.material as THREE.SpriteMaterial).dispose();
    }
    this.shown.clear();
  }

  dispose(): void {
    this.clear();
    this.textures['+'].dispose();
    this.textures['−'].dispose();
  }

  private create(): THREE.Sprite {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false }));
    sprite.renderOrder = RENDER_ORDER;
    this.group.add(sprite);
    return sprite;
  }
}

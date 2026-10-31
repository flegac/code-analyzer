import * as THREE from 'three';

import { type ClusterBounds, clusterTitle } from '../cluster/cluster-bounds';

const IDLE_OPACITY = 0.1;
const SELECTED_OPACITY = 0.28;
/** Height of a name on the screen, as a share of the screen: it stays readable at any distance. */
const NAME_SCREEN_SHARE = 0.032;
const SELECTED_NAME_FACTOR = 1.35;
const NAME_FONT_PX = 56;
/** More names than this would only hide one another; the biggest clusters keep theirs. */
const MAX_NAMES = 60;
const NAME_RENDER_ORDER = 1100;

export interface ShellMode {
  spheres: boolean;
  names: boolean;
  /** 2·tan(fov/2) of the camera: the height of the view at a distance of one. */
  viewHeight: number;
}

/** Translucent spheres around the clusters: one mesh per cluster, moved and scaled to its bounds. */
export class ClusterShells {
  readonly group = new THREE.Group();

  private readonly geometry = new THREE.SphereGeometry(1, 32, 16);
  private readonly meshes = new Map<string, THREE.Mesh>();
  private readonly names = new Map<string, THREE.Sprite>();
  private readonly raycaster = new THREE.Raycaster();

  update(bounds: readonly ClusterBounds[], colors: ReadonlyMap<unknown, string>, selected: string | null, mode: ShellMode): void {
    const alive = new Set(bounds.map((cluster) => cluster.key));
    for (const [key, mesh] of this.meshes) {
      if (alive.has(key)) continue;
      this.group.remove(mesh);
      (mesh.material as THREE.Material).dispose();
      this.meshes.delete(key);
    }
    for (const [key, sprite] of this.names) {
      if (alive.has(key)) continue;
      this.group.remove(sprite);
      disposeSprite(sprite);
      this.names.delete(key);
    }

    const named = new Set([...bounds].sort((a, b) => b.size - a.size).slice(0, MAX_NAMES).map((cluster) => cluster.key));
    for (const cluster of bounds) {
      const mesh = this.meshes.get(cluster.key) ?? this.create(cluster.key);
      mesh.visible = mode.spheres;
      mesh.position.set(cluster.center.x, cluster.center.y, cluster.center.z);
      mesh.scale.setScalar(cluster.radius);
      const material = mesh.material as THREE.MeshBasicMaterial;
      material.color.set(colors.get(cluster.group) ?? '#cccccc');
      material.opacity = cluster.key === selected ? SELECTED_OPACITY : IDLE_OPACITY;

      const showName = mode.names && named.has(cluster.key);
      const sprite = showName ? this.nameOf(cluster) : this.names.get(cluster.key);
      if (sprite) {
        sprite.visible = showName;
        // at the middle of its nodes, so that it never drifts away from them whatever the size of the sphere
        sprite.position.set(cluster.center.x, cluster.center.y, cluster.center.z);
        const height = NAME_SCREEN_SHARE * mode.viewHeight * (cluster.key === selected ? SELECTED_NAME_FACTOR : 1);
        sprite.scale.set(height * (sprite.userData['aspect'] as number), height, 1);
      }
    }
  }

  /** The clusters whose sphere the ray goes through. */
  hits(origin: THREE.Vector3, direction: THREE.Vector3): string[] {
    this.raycaster.set(origin, direction);
    // a sphere that is not drawn cannot be clicked
    const found = this.raycaster.intersectObjects([...this.meshes.values()].filter((mesh) => mesh.visible), false);
    return found.map((hit) => this.keyOf(hit.object)).filter((key): key is string => key !== undefined);
  }

  clear(): void {
    this.update([], new Map(), null, { spheres: false, names: false, viewHeight: 1 });
  }

  dispose(): void {
    this.clear();
    this.geometry.dispose();
  }

  private create(key: string): THREE.Mesh {
    const material = new THREE.MeshBasicMaterial({ transparent: true, opacity: IDLE_OPACITY, depthWrite: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(this.geometry, material);
    mesh.renderOrder = -1;
    this.meshes.set(key, mesh);
    this.group.add(mesh);
    return mesh;
  }

  private keyOf(object: THREE.Object3D): string | undefined {
    for (const [key, mesh] of this.meshes) if (mesh === object) return key;
    return undefined;
  }

  /** The sprite writing the title of a cluster, redrawn only when the title changes. */
  private nameOf(cluster: ClusterBounds): THREE.Sprite {
    const title = clusterTitle(cluster);
    const existing = this.names.get(cluster.key);
    if (existing && existing.userData['title'] === title) return existing;
    if (existing) {
      this.group.remove(existing);
      disposeSprite(existing);
    }
    const sprite = titleSprite(title);
    this.names.set(cluster.key, sprite);
    this.group.add(sprite);
    return sprite;
  }
}

/** A title on a canvas, shown by a sprite that keeps its size on the screen and is drawn over the nodes. */
function titleSprite(title: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas context unavailable');
  const font = `600 ${NAME_FONT_PX}px system-ui, sans-serif`;
  context.font = font;
  canvas.width = Math.ceil(context.measureText(title).width) + 24;
  canvas.height = NAME_FONT_PX + 20;
  context.font = font;
  context.textBaseline = 'middle';
  context.fillStyle = 'rgba(20, 22, 28, 0.72)';
  context.beginPath();
  context.roundRect(0, 0, canvas.width, canvas.height, 14);
  context.fill();
  context.fillStyle = '#ffffff';
  context.fillText(title, 12, canvas.height / 2 + 2);

  const material = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false });
  const sprite = new THREE.Sprite(material);
  sprite.renderOrder = NAME_RENDER_ORDER;
  sprite.userData = { title, aspect: canvas.width / canvas.height };
  return sprite;
}

function disposeSprite(sprite: THREE.Sprite): void {
  sprite.material.map?.dispose();
  sprite.material.dispose();
}

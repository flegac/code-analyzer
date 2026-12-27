import * as THREE from 'three';

import { type ClusterBounds, clusterTitle } from '../../layout/clusters/operations/cluster-bounds';
import type { Levels } from '../../layout/clusters/operations/level-marks';
import type { SphereColors } from '../../views/model/visual-config';
import { type FitItem, clampedHeight, fitLabels } from '../labels/label-fit';
import { legible } from '../labels/contrast';
import { pillTexture } from '../labels/pill-label';
import { CLUSTER_NAME_PX, CLUSTER_NAME_SHARE, CLUSTER_NAME_WORLD, logPosition, shareAt } from '../labels/label-size';

const IDLE_OPACITY = 0.1;
const SELECTED_OPACITY = 0.28;
/** The bubbles of the sub-clusters are white and fainter, so that the colours of the clusters around them stay the only ones. */
const SUB_COLOR = '#ffffff';
const SUB_OPACITY = 0.07;
/** A closed cluster stands for what it holds: fuller than the bubble around open ones, the sub-clusters more than the clusters. */
const CLOSED_OPACITY = { cluster: 0.18, sub: 0.55 };
/** The spheres coloured by how deep they are nested: the clusters themselves first, then each level inside. */
const LEVEL_COLORS = ['#4f8cff', '#2ec4b6', '#ffd166', '#ff8c5a'];
const WHITE = '#ffffff';
/** The rings marking the levels around the cluster looked at: colour, width as a share of the radius, opacity. */
export const LEVEL_RINGS = {
  current: { color: '#ffffff', width: 0.022, opacity: 0.95 },
  parent: { color: '#ffb000', width: 0.012, opacity: 0.8 },
  child: { color: '#4fd1ff', width: 0.014, opacity: 0.6 },
} as const;
type RingLevel = keyof typeof LEVEL_RINGS;
/** Share of its opacity a faded sphere or name keeps. */
const FADED = 0.2;
const NAME_FONT_PX = 64;

/** The colour of a sphere: its cluster's, white, or the one of its level (1 for the clusters, 2 and more for the ones inside). */
export function sphereColor(mode: SphereColors, level: number, clusterColor: string | undefined): string {
  if (mode === 'white') return WHITE;
  if (mode === 'levels') return LEVEL_COLORS[Math.min(Math.max(level, 1), LEVEL_COLORS.length) - 1];
  return level > 1 ? SUB_COLOR : (clusterColor ?? '#cccccc');
}
/** More names than this would only hide one another; the biggest clusters keep theirs. */
const MAX_NAMES = 60;
const NAME_RENDER_ORDER = 1100;

export interface ShellMode {
  spheres: boolean;
  /** The clusters are drawn as frames with their title in a band (see `ProjectFrames`): the faint box stays only to be clicked, and no name floats over them. */
  framed?: boolean;
  sphereColors: SphereColors;
  names: boolean;
  /** The camera and the size of the view in pixels, to keep the names from overlapping on the screen. */
  view: { camera: THREE.PerspectiveCamera; width: number; height: number };
  /** Height of a project title in the scene: names then keep their size in the scene instead of on the screen. */
  reference?: number;
  /** Looking at one cluster: names stay at the middle of their sphere and the nodes in front may hide them. */
  focused?: boolean;
  /** A cluster whose name is written at the top of its sphere rather than at its middle. */
  crowned?: string | null;
  /** The clusters that stay bright while one is looked at; the others fade. */
  lit?: ReadonlySet<string> | undefined;
  /** Whether a cluster is already named by what the screen shows of it (the card of its hub, big enough to be read). */
  namedByItself?: (cluster: ClusterBounds) => boolean;
}

interface NamePlace {
  key: string;
  sprite: THREE.Sprite;
  /** Height the name would have alone, in pixels. */
  wanted: number;
  weight: number;
}

/** Translucent spheres around the clusters: one mesh per cluster, moved and scaled to its bounds. */
/** Share of the way a name goes towards its target place at each frame. */
const EASING = 0.25;

export class ClusterShells {
  readonly group = new THREE.Group();

  private readonly geometry = new THREE.SphereGeometry(1, 32, 16);
  /** A rectangle of side 1 facing the camera: the clusters of cards in a plane are drawn as boxes of it. */
  private readonly plane = new THREE.PlaneGeometry(1, 1);
  private readonly meshes = new Map<string, THREE.Mesh>();
  private readonly subMeshes = new Map<string, THREE.Mesh>();
  private readonly closedMeshes: THREE.Mesh[] = [];
  private readonly names = new Map<string, THREE.Sprite>();
  private readonly raycaster = new THREE.Raycaster();

  update(bounds: readonly ClusterBounds[], colors: ReadonlyMap<unknown, string>, selected: string | null, checked: ReadonlySet<string>, mode: ShellMode): void {
    const viewHeight = 2 * Math.tan(THREE.MathUtils.degToRad(mode.view.camera.fov / 2));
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
    for (const key of this.shifts.keys()) if (!alive.has(key)) this.shifts.delete(key);

    const placed: NamePlace[] = [];
    const sizes = bounds.map((cluster) => cluster.size);
    const smallest = Math.min(...sizes);
    const biggest = Math.max(...sizes);
    const named = new Set([...bounds].sort((a, b) => b.size - a.size).slice(0, MAX_NAMES).map((cluster) => cluster.key));
    for (const cluster of bounds) {
      const mesh = this.meshes.get(cluster.key) ?? this.create(cluster.key);
      mesh.visible = mode.spheres;
      mesh.position.set(cluster.center.x, cluster.center.y, cluster.center.z);
      if (cluster.half) {
        mesh.geometry = this.plane;
        mesh.scale.set(2 * cluster.half.x, 2 * cluster.half.y, 1);
      } else {
        mesh.geometry = this.geometry;
        mesh.scale.setScalar(cluster.radius);
      }
      const material = mesh.material as THREE.MeshBasicMaterial;
      material.color.set(sphereColor(mode.sphereColors, 1, colors.get(cluster.group)));
      material.opacity = mode.framed ? 0 : cluster.key === selected ? SELECTED_OPACITY : IDLE_OPACITY;
      const faded = mode.lit !== undefined && !mode.lit.has(cluster.key);
      if (faded) material.opacity *= FADED;

      const showName = !mode.framed && mode.names && named.has(cluster.key) && !(mode.namedByItself?.(cluster) ?? false);
      const sprite = showName ? this.nameOf(cluster, sphereColor(mode.sphereColors === 'levels' ? 'levels' : 'clusters', 1, colors.get(cluster.group)), checked.has(cluster.key)) : this.names.get(cluster.key);
      if (sprite) {
        sprite.visible = showName;
        sprite.material.opacity = faded ? FADED : 1;
        // over everything from afar, an ordinary part of the scene once one cluster is looked at
        // with its neighbours around, their names are read as from afar
        sprite.material.depthTest = mode.focused === true && !mode.lit;
        sprite.renderOrder = cluster.key === selected ? NAME_RENDER_ORDER + 1 : NAME_RENDER_ORDER;
        // at the middle of its nodes, so that it never drifts away from them whatever the size of the sphere
        sprite.position.set(cluster.center.x, cluster.center.y, cluster.center.z);
        if (mode.crowned === cluster.key) sprite.position.addScaledVector(new THREE.Vector3(0, 1, 0).applyQuaternion(mode.view.camera.quaternion), cluster.radius);
        const position = logPosition(cluster.size, smallest, biggest);
        const reference = mode.reference ?? 0;
        const wanted =
          reference > 0
            ? clampedHeight(shareAt(position, CLUSTER_NAME_WORLD) * reference, mode.view.camera.position.distanceTo(sprite.position), viewHeight, mode.view.height, CLUSTER_NAME_PX)
            : shareAt(position, CLUSTER_NAME_SHARE) * mode.view.height;
        this.size(sprite, wanted, viewHeight, mode.view.height);
        if (showName) placed.push({ key: cluster.key, sprite, wanted, weight: cluster.key === selected ? Number.MAX_SAFE_INTEGER : faded ? cluster.size * 0.001 : cluster.size });
      }
    }
    if (!mode.focused || mode.lit) this.keepApart(placed, mode.view, viewHeight);
  }

  /** The faint white bubbles around the clusters inside the clusters; none removes them. */
  showSubBubbles(subs: readonly { id: string; center: { x: number; y: number; z: number }; radius: number; level: number }[], colors: SphereColors): void {
    const alive = new Set(subs.map((sub) => sub.id));
    for (const [id, mesh] of this.subMeshes) {
      if (alive.has(id)) continue;
      this.group.remove(mesh);
      (mesh.material as THREE.Material).dispose();
      this.subMeshes.delete(id);
    }
    for (const sub of subs) {
      let mesh = this.subMeshes.get(sub.id);
      if (!mesh) {
        const material = new THREE.MeshBasicMaterial({ color: SUB_COLOR, transparent: true, opacity: SUB_OPACITY, depthWrite: false, side: THREE.DoubleSide });
        mesh = new THREE.Mesh(this.geometry, material);
        mesh.renderOrder = -1;
        this.subMeshes.set(sub.id, mesh);
        this.group.add(mesh);
      }
      (mesh.material as THREE.MeshBasicMaterial).color.set(sphereColor(colors, sub.level, undefined));
      mesh.position.set(sub.center.x, sub.center.y, sub.center.z);
      mesh.scale.setScalar(sub.radius);
    }
  }

  /** The clusters drawn closed, in place of their inside; none removes them. */
  showClosed(spheres: readonly { center: { x: number; y: number; z: number }; radius: number; depth: number; color?: string | undefined; faded?: boolean }[]): void {
    while (this.closedMeshes.length > spheres.length) {
      const mesh = this.closedMeshes.pop()!;
      this.group.remove(mesh);
      (mesh.material as THREE.Material).dispose();
    }
    spheres.forEach((sphere, index) => {
      let mesh = this.closedMeshes[index];
      if (!mesh) {
        mesh = new THREE.Mesh(this.geometry, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
        this.closedMeshes.push(mesh);
        this.group.add(mesh);
      }
      const material = mesh.material as THREE.MeshBasicMaterial;
      material.color.set(sphere.color ?? SUB_COLOR);
      material.opacity = (sphere.depth > 1 ? CLOSED_OPACITY.sub : CLOSED_OPACITY.cluster) * (sphere.faded ? FADED : 1);
      mesh.position.set(sphere.center.x, sphere.center.y, sphere.center.z);
      mesh.scale.setScalar(sphere.radius);
    });
  }

  private readonly rings: { level: RingLevel; mesh: THREE.Mesh }[] = [];

  /** A ring facing the camera round the cluster looked at, the one holding it and those it holds; null removes them. */
  showLevels(levels: Levels<{ center: { x: number; y: number; z: number }; radius: number }> | null, camera: THREE.Camera): void {
    const wanted: { level: RingLevel; center: { x: number; y: number; z: number }; radius: number }[] = levels
      ? [
          { level: 'current' as const, ...levels.current },
          ...(levels.parent ? [{ level: 'parent' as const, ...levels.parent }] : []),
          ...levels.children.map((child) => ({ level: 'child' as const, ...child })),
        ]
      : [];
    while (this.rings.length > 0 && (this.rings.length > wanted.length || this.rings.some((ring, index) => ring.level !== wanted[index].level))) {
      const { mesh } = this.rings.pop()!;
      this.group.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    wanted.forEach(({ level, center, radius }, index) => {
      let ring = this.rings[index];
      if (!ring) {
        const { color, width, opacity } = LEVEL_RINGS[level];
        const material = new THREE.MeshBasicMaterial({ color, opacity, transparent: true, depthTest: false, depthWrite: false });
        ring = { level, mesh: new THREE.Mesh(new THREE.RingGeometry(1 - width, 1, 96), material) };
        this.rings.push(ring);
        this.group.add(ring.mesh);
      }
      ring.mesh.position.set(center.x, center.y, center.z);
      ring.mesh.scale.setScalar(radius);
      ring.mesh.quaternion.copy(camera.quaternion);
    });
  }

  /**
   * Names are as big on the screen whatever the distance, so those of clusters that look close overlap. In the screen
   * plane they are parted a little, the bigger clusters keeping their place, then put back in the scene.
   */
  private keepApart(names: readonly NamePlace[], { camera, width, height }: ShellMode['view'], viewHeight: number): void {
    const projected = new Map<string, { place: NamePlace; depth: number }>();
    const items: FitItem[] = [];
    for (const place of names) {
      const ndc = place.sprite.position.clone().project(camera);
      if (ndc.z > 1) {
        place.sprite.visible = false;
        continue;
      }
      items.push({
        id: place.key,
        x: (ndc.x * 0.5 + 0.5) * width,
        y: (-ndc.y * 0.5 + 0.5) * height,
        aspect: place.sprite.userData['aspect'] as number,
        weight: place.weight,
        wanted: place.wanted,
      });
      projected.set(place.key, { place, depth: ndc.z });
    }

    const fitted = fitLabels(items, { minHeight: CLUSTER_NAME_PX.min * 0.6 });
    for (const item of items) {
      const { place, depth } = projected.get(item.id)!;
      const at = fitted.get(item.id);
      place.sprite.visible = at !== undefined;
      if (!at) continue;
      this.size(place.sprite, at.height, viewHeight, height);
      // the shift eases towards its target, so that names do not jump when the neighbours change
      const before = this.shifts.get(place.key) ?? { x: 0, y: 0 };
      const shift = { x: before.x + (at.x - item.x - before.x) * EASING, y: before.y + (at.y - item.y - before.y) * EASING };
      this.shifts.set(place.key, shift);
      place.sprite.position.set(((item.x + shift.x) / width) * 2 - 1, -((item.y + shift.y) / height) * 2 + 1, depth).unproject(camera);
    }
  }

  /** Gives a name the height `pixels` on a screen `screenPx` high. */
  private size(sprite: THREE.Sprite, pixels: number, viewHeight: number, screenPx: number): void {
    const world = (pixels / screenPx) * viewHeight;
    sprite.scale.set(world * (sprite.userData['aspect'] as number), world, 1);
  }

  private readonly shifts = new Map<string, { x: number; y: number }>();

  /**
   * The name under a click (`pointer` in normalised device coordinates), and whether the click is on its tick.
   * Names are drawn over everything, so they come before the nodes behind them.
   */
  nameAt(pointer: { x: number; y: number }, camera: THREE.Camera): { key: string; onTick: boolean } | null {
    this.raycaster.setFromCamera(new THREE.Vector2(pointer.x, pointer.y), camera);
    const visible = [...this.names.values()].filter((sprite) => sprite.visible);
    const [hit] = this.raycaster.intersectObjects(visible, false);
    if (!hit) return null;
    const key = [...this.names].find(([, sprite]) => sprite === hit.object)?.[0];
    if (key === undefined) return null;
    return { key, onTick: (hit.uv?.x ?? 1) < (hit.object.userData['tickZone'] as number) };
  }

  /** The clusters whose sphere the ray goes through. */
  hits(origin: THREE.Vector3, direction: THREE.Vector3): string[] {
    this.raycaster.set(origin, direction);
    // a sphere that is not drawn cannot be clicked
    const found = this.raycaster.intersectObjects([...this.meshes.values()].filter((mesh) => mesh.visible), false);
    return found.map((hit) => this.keyOf(hit.object)).filter((key): key is string => key !== undefined);
  }

  clear(): void {
    this.update([], new Map(), null, new Set(), { spheres: false, sphereColors: 'white', names: false, view: { camera: new THREE.PerspectiveCamera(), width: 1, height: 1 } });
    this.showSubBubbles([], 'white');
    this.showClosed([]);
    this.showLevels(null, new THREE.PerspectiveCamera());
  }

  dispose(): void {
    this.clear();
    this.geometry.dispose();
    this.plane.dispose();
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

  /** The sprite writing the title of a cluster, redrawn only when what it shows changes. */
  private nameOf(cluster: ClusterBounds, color: string, checked: boolean): THREE.Sprite {
    const title = clusterTitle(cluster);
    const look = `${title}|${color}|${checked}`;
    const existing = this.names.get(cluster.key);
    if (existing && existing.userData['look'] === look) return existing;
    if (existing) {
      this.group.remove(existing);
      disposeSprite(existing);
    }
    const sprite = titleSprite(title, color, checked, look);
    this.names.set(cluster.key, sprite);
    this.group.add(sprite);
    return sprite;
  }
}

/** A title in a pill of the colour of its cluster, as a sprite that keeps its size on the screen and is drawn over the nodes. */
function titleSprite(title: string, color: string, checked: boolean, look: string): THREE.Sprite {
  const { fill, text } = legible(color);
  const { texture, aspect } = pillTexture(title, { fill, stroke: checked ? '#ffffff' : 'rgba(20, 22, 28, 0.85)', text, fontPx: NAME_FONT_PX });
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false });
  const sprite = new THREE.Sprite(material);
  sprite.renderOrder = NAME_RENDER_ORDER;
  sprite.userData = { look, aspect, tickZone: 0 };
  return sprite;
}

function disposeSprite(sprite: THREE.Sprite): void {
  sprite.material.map?.dispose();
  sprite.material.dispose();
}

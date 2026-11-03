import * as THREE from 'three';

import { type ClusterBounds, clusterTitle } from '../cluster/cluster-bounds';
import { type LabelSpot, placeLabels } from './label-callouts';
import { legible } from './contrast';
import { pillTexture } from './pill-label';
import { TIER_SHARE } from './sub-cluster-labels';

const IDLE_OPACITY = 0.1;
const SELECTED_OPACITY = 0.28;
/** The bubbles of the sub-clusters are white and fainter, so that the colours of the clusters around them stay the only ones. */
const SUB_COLOR = '#ffffff';
const SUB_OPACITY = 0.07;
/** Height of a name on the screen, as a share of the screen: it stays readable at any distance. */
const NAME_SCREEN_SHARE = TIER_SHARE[1];
const NAME_FONT_PX = 64;
/** More names than this would only hide one another; the biggest clusters keep theirs. */
const MAX_NAMES = 60;
const NAME_RENDER_ORDER = 1100;

export interface ShellMode {
  spheres: boolean;
  names: boolean;
  /** The camera and the size of the view in pixels, to keep the names from overlapping on the screen. */
  view: { camera: THREE.PerspectiveCamera; width: number; height: number };
  /** Looking at one cluster: names stay at the middle of their sphere and the nodes in front may hide them. */
  focused?: boolean;
}


interface NamePlace {
  key: string;
  sprite: THREE.Sprite;
  /** Height of the name as a share of the screen. */
  share: number;
  weight: number;
  /** Where the cluster is, and how big. */
  center: THREE.Vector3;
  radius: number;
  color: string;
}

/** Translucent spheres around the clusters: one mesh per cluster, moved and scaled to its bounds. */
/** Share of the way a name goes towards its target place at each frame. */
const EASING = 0.25;

export class ClusterShells {
  readonly group = new THREE.Group();

  constructor() {
    this.group.add(this.leaderLines, this.leaderDots);
  }

  private readonly geometry = new THREE.SphereGeometry(1, 32, 16);
  private readonly meshes = new Map<string, THREE.Mesh>();
  private readonly subMeshes = new Map<string, THREE.Mesh>();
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
    for (const key of this.eased.keys()) if (!alive.has(key)) this.eased.delete(key);

    const placed: NamePlace[] = [];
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
      const sprite = showName ? this.nameOf(cluster, colors.get(cluster.group) ?? '#cccccc', checked.has(cluster.key)) : this.names.get(cluster.key);
      if (sprite) {
        sprite.visible = showName;
        // over everything from afar, an ordinary part of the scene once one cluster is looked at
        sprite.material.depthTest = mode.focused === true;
        // at the middle of its nodes, so that it never drifts away from them whatever the size of the sphere
        sprite.position.set(cluster.center.x, cluster.center.y, cluster.center.z);
        const share = NAME_SCREEN_SHARE;
        sprite.scale.set(share * viewHeight * (sprite.userData['aspect'] as number), share * viewHeight, 1);
        if (showName) placed.push({ key: cluster.key, sprite, share, weight: cluster.size, center: new THREE.Vector3(cluster.center.x, cluster.center.y, cluster.center.z), radius: cluster.radius, color: colors.get(cluster.group) ?? '#cccccc' });
      }
    }
    if (mode.focused) this.drawLeaders([]);
    else this.arrange(placed, mode.view);
  }

  /** The faint white bubbles around the clusters inside the clusters; none removes them. */
  showSubBubbles(subs: readonly { id: string; center: { x: number; y: number; z: number }; radius: number }[]): void {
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
      mesh.position.set(sub.center.x, sub.center.y, sub.center.z);
      mesh.scale.setScalar(sub.radius);
    }
  }

  /**
   * Names are as big on the screen whatever the distance. Those of clusters too small to hold theirs are set out around
   * the drawing, each joined to its cluster by a thin line; the others stay over their cluster. See `placeLabels`.
   */
  private arrange(names: readonly NamePlace[], { camera, width, height }: ShellMode['view']): void {
    const viewHeight = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const eye = camera.getWorldPosition(new THREE.Vector3());
    const spots: LabelSpot[] = [];
    const depths = new Map<string, number>();
    for (const place of names) {
      const ndc = place.center.clone().project(camera);
      if (ndc.z > 1) {
        place.sprite.visible = false;
        continue;
      }
      const boxHeight = place.share * height;
      const distance = Math.max(eye.distanceTo(place.center), 1e-6);
      spots.push({
        id: place.key,
        x: (ndc.x * 0.5 + 0.5) * width,
        y: (-ndc.y * 0.5 + 0.5) * height,
        radiusPx: (place.radius * height) / (distance * viewHeight),
        width: boxHeight * (place.sprite.userData['aspect'] as number),
        height: boxHeight,
        weight: place.weight,
      });
      depths.set(place.key, ndc.z);
    }

    const places = placeLabels(spots, { width, height });
    const leaders: { from: THREE.Vector3; to: THREE.Vector3; color: string }[] = [];
    for (const place of names) {
      const at = places.get(place.key);
      const depth = depths.get(place.key);
      if (!at || depth === undefined) continue;
      if (at.kind === 'hidden') {
        place.sprite.visible = false;
        this.eased.delete(place.key);
        continue;
      }
      // the names ease towards their place, so that they do not jump when the others change
      const before = this.eased.get(place.key);
      const now = before ? { x: before.x + (at.x - before.x) * EASING, y: before.y + (at.y - before.y) * EASING } : { x: at.x, y: at.y };
      this.eased.set(place.key, now);
      place.sprite.position.set((now.x / width) * 2 - 1, -(now.y / height) * 2 + 1, depth).unproject(camera);
      if (at.kind === 'callout') leaders.push({ from: place.center, to: place.sprite.position.clone(), color: place.color });
    }
    this.drawLeaders(leaders);
  }

  private readonly eased = new Map<string, { x: number; y: number }>();

  /** The thin lines joining the names set out to their cluster: pale, ending in a dot of the cluster's colour. */
  private drawLeaders(leaders: readonly { from: THREE.Vector3; to: THREE.Vector3; color: string }[]): void {
    const lines = new Float32Array(leaders.length * 6);
    const dots = new Float32Array(leaders.length * 3);
    const colors = new Float32Array(leaders.length * 3);
    const tint = new THREE.Color();
    leaders.forEach(({ from, to, color }, index) => {
      from.toArray(lines, index * 6);
      to.toArray(lines, index * 6 + 3);
      from.toArray(dots, index * 3);
      tint.set(color).toArray(colors, index * 3);
    });
    this.leaderLines.geometry.setAttribute('position', new THREE.BufferAttribute(lines, 3));
    this.leaderDots.geometry.setAttribute('position', new THREE.BufferAttribute(dots, 3));
    this.leaderDots.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.leaderLines.visible = this.leaderDots.visible = leaders.length > 0;
  }

  private readonly leaderLines = leaderLines();
  private readonly leaderDots = leaderDots();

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
    this.update([], new Map(), null, new Set(), { spheres: false, names: false, view: { camera: new THREE.PerspectiveCamera(), width: 1, height: 1 } });
    this.showSubBubbles([]);
  }

  dispose(): void {
    this.clear();
    this.geometry.dispose();
    this.leaderLines.geometry.dispose();
    this.leaderDots.geometry.dispose();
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
    const title = `${checked ? '☑' : '☐'} ${clusterTitle(cluster)}`;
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
  // the left of the box holds the tick: a click there checks the cluster
  const tickZone = Math.min(0.5, (NAME_FONT_PX * 1.9) / ((texture.image as HTMLCanvasElement).width || 1));
  sprite.userData = { look, aspect, tickZone };
  return sprite;
}

function disposeSprite(sprite: THREE.Sprite): void {
  sprite.material.map?.dispose();
  sprite.material.dispose();
}

const LEADER_COLOR = '#ffffff';
const LEADER_OPACITY = 0.5;
const LEADER_RENDER_ORDER = 1090;
const LEADER_DOT_PX = 6;

function leaderLines(): THREE.LineSegments {
  const material = new THREE.LineBasicMaterial({ color: LEADER_COLOR, transparent: true, opacity: LEADER_OPACITY, depthTest: false, depthWrite: false });
  const lines = new THREE.LineSegments(new THREE.BufferGeometry(), material);
  lines.frustumCulled = false;
  lines.renderOrder = LEADER_RENDER_ORDER;
  lines.visible = false;
  return lines;
}

function leaderDots(): THREE.Points {
  const material = new THREE.PointsMaterial({ vertexColors: true, size: LEADER_DOT_PX, sizeAttenuation: false, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false });
  const dots = new THREE.Points(new THREE.BufferGeometry(), material);
  dots.frustumCulled = false;
  dots.renderOrder = LEADER_RENDER_ORDER;
  dots.visible = false;
  return dots;
}

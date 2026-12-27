import * as THREE from 'three';

import type { Point } from '../../layout/clusters/operations/cluster-bounds';
import { type FitItem, clampedHeight, fitLabels } from '../labels/label-fit';
import { legible } from '../labels/contrast';
import { SUB_NAME_PX, SUB_NAME_SHARE, SUB_NAME_WORLD, logPosition, shareAt } from '../labels/label-size';
import { pillTexture } from '../labels/pill-label';

/** Tier 1 is the cluster looked at (named by the shells); each tier has its own fixed name size. */
export type LabelTier = 2 | 3;

export interface SubLabel {
  id: string;
  text: string;
  center: Point;
  radius: number;
  /** 2 for the clusters right inside the ones looked at, 3 for all those further down: one name size per tier. */
  tier: LabelTier;
  /** How deep the cluster is nested: 1 for the clusters themselves, 2 for the ones inside them... */
  level: number;
  color: string;
}

export interface LabelView {
  camera: THREE.PerspectiveCamera;
  width: number;
  height: number;
  /** Height of a project title in the scene: names then keep their size in the scene instead of on the screen. */
  reference?: number;
  /** Looking at one cluster: names stay at the middle of their sphere and the nodes in front may hide them. */
  focused?: boolean;
}

/** A cluster smaller than this on the screen (its radius, in pixels) is not named yet: zoom in and its name appears. */
const MIN_RADIUS_PX = 22;
/** Radii on the screen, in pixels, that get the smallest and the biggest name. */
const SMALL_PX = 22;
const BIG_PX = 240;
/** The same radii, in heights of a project title, when the names are sized in the scene. */
const SMALL_RADII = 1.5;
const BIG_RADII = 30;
/** More names than this would only hide one another; the biggest on the screen keep theirs. */
const MAX_LABELS = 70;
const FONT_PX = 56;
const RENDER_ORDER = 1050;

/**
 * Names for the clusters inside the clusters, in the scene: those right inside the ones looked at are always named, the
 * deeper ones once they are big enough on the screen, so that zooming in towards a part shows the parts inside it. The names keep their size on the screen, are parted where
 * they overlap and are drawn over the nodes.
 */
export class SubClusterLabels {
  readonly group = new THREE.Group();

  private readonly sprites = new Map<string, THREE.Sprite>();

  private readonly raycaster = new THREE.Raycaster();

  /** `checked`: the ids of the labels drawn with a ticked box. */
  update(labels: readonly SubLabel[], { camera, width, height, focused = false, reference = 0 }: LabelView, checked: ReadonlySet<string> = new Set()): void {
    const viewHeight = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    camera.updateMatrixWorld();

    const alive = new Set(labels.map((label) => label.id));
    for (const [id, sprite] of this.sprites) {
      if (alive.has(id)) continue;
      this.group.remove(sprite);
      dispose(sprite);
      this.sprites.delete(id);
    }

    const candidates: { label: SubLabel; sprite: THREE.Sprite; wanted: number; radiusPx: number; x: number; y: number; depth: number }[] = [];
    const eye = new THREE.Vector3();
    camera.getWorldPosition(eye);
    const centre = new THREE.Vector3();
    for (const label of labels) {
      centre.set(label.center.x, label.center.y, label.center.z);
      const ndc = centre.clone().project(camera);
      const distance = Math.max(eye.distanceTo(centre), 1e-6);
      const radiusPx = (label.radius * height) / (distance * viewHeight);
      const onScreen = ndc.z <= 1 && Math.abs(ndc.x) <= 1.1 && Math.abs(ndc.y) <= 1.1;
      if (!onScreen || (label.tier === 3 && radiusPx < MIN_RADIUS_PX)) continue;
      const wanted =
        reference > 0
          ? clampedHeight(shareAt(logPosition(label.radius / reference, SMALL_RADII, BIG_RADII), SUB_NAME_WORLD) * reference, distance, viewHeight, height, SUB_NAME_PX)
          : shareAt(logPosition(radiusPx, SMALL_PX, BIG_PX), SUB_NAME_SHARE) * height;
      candidates.push({ label, sprite: this.spriteOf(label, checked.has(label.id)), wanted, radiusPx, depth: ndc.z, x: (ndc.x * 0.5 + 0.5) * width, y: (-ndc.y * 0.5 + 0.5) * height });
    }
    candidates.sort((a, b) => a.label.tier - b.label.tier || b.radiusPx - a.radiusPx);
    const shown = candidates.slice(0, MAX_LABELS);
    const shownIds = new Set(shown.map((candidate) => candidate.label.id));
    for (const [id, sprite] of this.sprites) sprite.visible = shownIds.has(id);

    const items: FitItem[] = shown.map((candidate) => ({
      id: candidate.label.id,
      x: candidate.x,
      y: candidate.y,
      aspect: candidate.sprite.userData['aspect'] as number,
      weight: candidate.radiusPx * (4 - candidate.label.tier),
      wanted: candidate.wanted,
    }));
    // looking at one cluster, its names stay where they are and as big as the scene makes them
    const fitted = focused ? new Map(items.map((item) => [item.id, { x: item.x, y: item.y, height: item.wanted }])) : fitLabels(items, { minHeight: SUB_NAME_PX.min * 0.6 });
    for (const candidate of shown) {
      const at = fitted.get(candidate.label.id);
      candidate.sprite.visible = at !== undefined;
      if (!at) continue;
      const scaleHeight = (at.height / height) * viewHeight;
      candidate.sprite.material.depthTest = focused;
      candidate.sprite.scale.set(scaleHeight * (candidate.sprite.userData['aspect'] as number), scaleHeight, 1);
      candidate.sprite.position.set((at.x / width) * 2 - 1, -(at.y / height) * 2 + 1, candidate.depth).unproject(camera);
    }
  }

  /** Whether a name is written now. */
  shows(id: string): boolean {
    return this.sprites.get(id)?.visible === true;
  }

  clear(): void {
    for (const sprite of this.sprites.values()) {
      this.group.remove(sprite);
      dispose(sprite);
    }
    this.sprites.clear();
  }

  dispose(): void {
    this.clear();
  }

  /** The name under a click (`pointer` in normalised device coordinates), and whether the click is on its tick. */
  nameAt(pointer: { x: number; y: number }, camera: THREE.Camera): { id: string; onTick: boolean } | null {
    this.raycaster.setFromCamera(new THREE.Vector2(pointer.x, pointer.y), camera);
    const [hit] = this.raycaster.intersectObjects([...this.sprites.values()].filter((sprite) => sprite.visible), false);
    if (!hit) return null;
    const id = [...this.sprites].find(([, sprite]) => sprite === hit.object)?.[0];
    return id === undefined ? null : { id, onTick: (hit.uv?.x ?? 1) < (hit.object.userData['tickZone'] as number) };
  }

  private spriteOf(label: SubLabel, checked: boolean): THREE.Sprite {
    const text = label.text;
    const look = `${text}|${label.color}`;
    const existing = this.sprites.get(label.id);
    if (existing && existing.userData['look'] === look) return existing;
    if (existing) {
      this.group.remove(existing);
      dispose(existing);
    }
    const { fill, text: ink } = legible(`#${new THREE.Color(label.color).multiplyScalar(0.72).getHexString()}`);
    const { texture, aspect } = pillTexture(text, { fill, stroke: checked ? '#ffffff' : 'rgba(255, 255, 255, 0.35)', text: ink, fontPx: FONT_PX });
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false });
    const sprite = new THREE.Sprite(material);
    sprite.renderOrder = RENDER_ORDER;
    sprite.userData = { look, aspect, tickZone: 0 };
    this.group.add(sprite);
    this.sprites.set(label.id, sprite);
    return sprite;
  }
}

function dispose(sprite: THREE.Sprite): void {
  sprite.material.map?.dispose();
  sprite.material.dispose();
}

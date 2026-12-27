import * as THREE from 'three';

import { pillTexture } from '../labels/pill-label';

/** 2·tan(fov/2) of the default camera. */
const DEFAULT_VIEW_HEIGHT = 0.93;
const NAME_FONT_PX = 72;
/** Height of a name on the screen, as a share of the screen. */
const NAME_SCREEN_SHARE = 0.065;
const NAME_RENDER_ORDER = 1000;

/** The name of one sub-project, over the spheres its nodes sit on. */
export interface SphereGuide {
  center: { x: number; y: number; z: number };
  radii: readonly number[];
  name?: string;
}

/** The names of the sub-projects, floating over their systems of spheres and keeping their size on the screen. */
export class SphereGuides {
  readonly group = new THREE.Group();
  private viewHeight = DEFAULT_VIEW_HEIGHT;

  /** Sizes the names for the camera: they keep their height on the screen. `viewHeight` is 2·tan(fov/2). */
  scaleNames(viewHeight: number): void {
    this.viewHeight = viewHeight;
    const height = NAME_SCREEN_SHARE * viewHeight;
    this.group.traverse((child) => {
      if (child instanceof THREE.Sprite) child.scale.set(height * (child.userData['aspect'] as number), height, 1);
    });
  }

  /** Names every system that has one; none clears them. */
  show(guides: readonly SphereGuide[]): void {
    this.clear();
    for (const guide of guides) {
      if (!guide.name) continue;
      const label = nameSprite(guide.name, guide.radii[guide.radii.length - 1] ?? 0);
      label.position.add(new THREE.Vector3(guide.center.x, guide.center.y, guide.center.z));
      this.group.add(label);
    }
    this.scaleNames(this.viewHeight);
  }

  clear(): void {
    this.group.traverse((child) => {
      if (child instanceof THREE.Sprite) {
        child.material.map?.dispose();
        child.material.dispose();
      }
    });
    this.group.clear();
  }
}

/** The name of a sub-project in a box, floating over its outer sphere. */
function nameSprite(name: string, radius: number): THREE.Sprite {
  const { texture, aspect } = pillTexture(name, { fill: '#1b2a4a', stroke: '#4f8cff', text: '#ffffff', fontPx: NAME_FONT_PX });
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false });
  const sprite = new THREE.Sprite(material);
  sprite.userData['aspect'] = aspect;
  sprite.position.set(0, radius * 1.12, 0);
  sprite.renderOrder = NAME_RENDER_ORDER;
  return sprite;
}

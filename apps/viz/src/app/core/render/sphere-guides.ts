import * as THREE from 'three';

import { pillTexture } from './pill-label';

const SEGMENTS = 128;
const INNER_COLOR = '#4f8cff';
const OUTER_COLOR = '#ff9f43';
/** 2·tan(fov/2) of the default camera. */
const DEFAULT_VIEW_HEIGHT = 0.93;
const SHELL_OUTER_COLOR = '#9fb6ff';
const SHELL_INNER_COLOR = '#ffd08a';
const NAME_FONT_PX = 72;
/** Height of a name on the screen, as a share of the screen. */
const NAME_SCREEN_SHARE = 0.065;
const NAME_RENDER_ORDER = 1000;

/** A sphere holding a cluster of the hierarchy and what is inside it. */
export interface ShellGuide {
  center: { x: number; y: number; z: number };
  radius: number;
  /** 0 for the outermost. */
  depth: number;
}

/** The concentric spheres of one sub-project. */
export interface SphereGuide {
  center: { x: number; y: number; z: number };
  radii: readonly number[];
  /** Drawn above the spheres when given. */
  name?: string;
}

/** The concentric spheres nodes are kept on, drawn as three great circles each, innermost bluest. */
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

  /** Draws the spheres of every system, and the spheres of the clusters around them; none clears them. */
  show(guides: readonly SphereGuide[], shells: readonly ShellGuide[] = []): void {
    this.clear();
    // circles of one colour are drawn together: a call each would be thousands of them
    const batches = new Map<string, { color: THREE.Color; opacity: number; segments: number[] }>();
    const add = (color: THREE.Color, opacity: number, center: ShellGuide['center'], radius: number) => {
      const key = `${color.getHexString()}|${opacity.toFixed(3)}`;
      const batch = batches.get(key) ?? { color, opacity, segments: [] };
      batches.set(key, batch);
      for (const circle of greatCircles(radius)) circleSegments(circle, center, batch.segments);
    };

    for (const shell of shells) {
      const color = new THREE.Color(SHELL_OUTER_COLOR).lerp(new THREE.Color(SHELL_INNER_COLOR), Math.min(1, shell.depth / 4));
      add(color, Math.max(0.12, 0.34 - shell.depth * 0.05), shell.center, shell.radius);
    }
    const inner = new THREE.Color(INNER_COLOR);
    const outer = new THREE.Color(OUTER_COLOR);
    for (const guide of guides) {
      guide.radii.forEach((radius, index) => {
        const color = inner.clone().lerp(outer, guide.radii.length > 1 ? index / (guide.radii.length - 1) : 0);
        add(color, 0.35, guide.center, radius);
      });
      if (guide.name) {
        const label = nameSprite(guide.name, guide.radii[guide.radii.length - 1]);
        label.position.add(new THREE.Vector3(guide.center.x, guide.center.y, guide.center.z));
        this.group.add(label);
      }
    }

    for (const { color, opacity, segments } of batches.values()) {
      const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(segments, 3));
      const material = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
      const lines = new THREE.LineSegments(geometry, material);
      lines.frustumCulled = false;
      this.group.add(lines);
    }
    this.scaleNames(this.viewHeight);
  }

  clear(): void {
    this.group.traverse((child) => {
      if (child instanceof THREE.LineSegments) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      } else if (child instanceof THREE.Sprite) {
        child.material.map?.dispose();
        child.material.dispose();
      }
    });
    this.group.clear();
  }
}

/** The segments of a closed circle, translated to `center`, appended to `out`. */
function circleSegments(circle: THREE.BufferGeometry, center: ShellGuide['center'], out: number[]): void {
  const points = circle.getAttribute('position');
  for (let i = 0; i < points.count; i++) {
    const next = (i + 1) % points.count;
    out.push(points.getX(i) + center.x, points.getY(i) + center.y, points.getZ(i) + center.z);
    out.push(points.getX(next) + center.x, points.getY(next) + center.y, points.getZ(next) + center.z);
  }
  circle.dispose();
}

/** The name of a sub-project in a box, floating over its outer sphere and keeping its size on the screen. */
function nameSprite(name: string, radius: number): THREE.Sprite {
  const { texture, aspect } = pillTexture(name, { fill: '#1b2a4a', stroke: '#4f8cff', text: '#ffffff', fontPx: NAME_FONT_PX });
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false });
  const sprite = new THREE.Sprite(material);
  sprite.userData['aspect'] = aspect;
  sprite.position.set(0, radius * 1.12, 0);
  sprite.renderOrder = NAME_RENDER_ORDER;
  return sprite;
}

/** The circles of radius `radius` in the three planes through the origin. */
function greatCircles(radius: number): THREE.BufferGeometry[] {
  const planes: ((angle: number) => [number, number, number])[] = [
    (angle) => [Math.cos(angle), Math.sin(angle), 0],
    (angle) => [Math.cos(angle), 0, Math.sin(angle)],
    (angle) => [0, Math.cos(angle), Math.sin(angle)],
  ];
  return planes.map((point) => {
    const positions = new Float32Array(SEGMENTS * 3);
    for (let i = 0; i < SEGMENTS; i++) {
      const [x, y, z] = point((i / SEGMENTS) * Math.PI * 2);
      positions.set([x * radius, y * radius, z * radius], i * 3);
    }
    return new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(positions, 3));
  });
}

import * as THREE from 'three';

const SEGMENTS = 128;
const INNER_COLOR = '#4f8cff';
const OUTER_COLOR = '#ff9f43';
const NAME_FONT_PX = 48;
/** Height of a name relative to the outer radius of its spheres. */
const NAME_HEIGHT_RATIO = 0.12;
const NAME_RENDER_ORDER = 1000;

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

  /** Draws the spheres of every system; none clears them. */
  show(guides: readonly SphereGuide[]): void {
    this.clear();
    const inner = new THREE.Color(INNER_COLOR);
    const outer = new THREE.Color(OUTER_COLOR);
    for (const guide of guides) {
      const system = new THREE.Group();
      system.position.set(guide.center.x, guide.center.y, guide.center.z);
      guide.radii.forEach((radius, index) => {
        const color = inner.clone().lerp(outer, guide.radii.length > 1 ? index / (guide.radii.length - 1) : 0);
        const material = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false });
        for (const circle of greatCircles(radius)) system.add(new THREE.LineLoop(circle, material));
      });
      if (guide.name) system.add(nameSprite(guide.name, guide.radii[guide.radii.length - 1]));
      this.group.add(system);
    }
  }

  clear(): void {
    this.group.traverse((child) => {
      if (child instanceof THREE.LineLoop) {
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

/** The name of a sub-project, floating over its outer sphere. */
function nameSprite(name: string, radius: number): THREE.Sprite {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas context unavailable');
  const font = `${NAME_FONT_PX}px system-ui, sans-serif`;
  context.font = font;
  canvas.width = Math.ceil(context.measureText(name).width) + 8;
  canvas.height = NAME_FONT_PX + 8;
  context.font = font;
  context.fillStyle = '#e6e6e6';
  context.textBaseline = 'middle';
  context.fillText(name, 4, canvas.height / 2);

  const material = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthTest: false, depthWrite: false });
  const sprite = new THREE.Sprite(material);
  const height = radius * NAME_HEIGHT_RATIO;
  sprite.scale.set((height * canvas.width) / canvas.height, height, 1);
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

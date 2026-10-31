import * as THREE from 'three';

const SEGMENTS = 128;
const INNER_COLOR = '#4f8cff';
const OUTER_COLOR = '#ff9f43';

/** The concentric spheres nodes are kept on, drawn as three great circles each, innermost bluest. */
export class SphereGuides {
  readonly group = new THREE.Group();

  /** Draws one sphere per radius; no radius clears them. */
  show(radii: readonly number[]): void {
    this.clear();
    const inner = new THREE.Color(INNER_COLOR);
    const outer = new THREE.Color(OUTER_COLOR);
    radii.forEach((radius, index) => {
      const color = inner.clone().lerp(outer, radii.length > 1 ? index / (radii.length - 1) : 0);
      const material = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false });
      for (const circle of greatCircles(radius)) this.group.add(new THREE.LineLoop(circle, material));
    });
  }

  clear(): void {
    for (const child of this.group.children) {
      const line = child as THREE.LineLoop;
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    }
    this.group.clear();
  }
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

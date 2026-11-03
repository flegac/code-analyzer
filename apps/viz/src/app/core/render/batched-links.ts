import * as THREE from 'three';

export interface LinkEnds {
  source: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
  color: string;
  /** Radius of the nodes at the ends: particles run between their surfaces. */
  sourceRadius?: number;
  targetRadius?: number;
}

/**
 * Every link of a big graph as one set of line segments, drawn in a single call: a link of its own costs a draw call,
 * which is what makes thousands of them slow. Lines have no thickness; the direction is shown by particles (see
 * `BatchedParticles`).
 */
export class BatchedLinks {
  readonly object: THREE.LineSegments;
  private readonly material: THREE.LineBasicMaterial;
  private ends: readonly LinkEnds[] = [];
  private positions = new Float32Array(0);

  constructor() {
    this.material = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 1, depthWrite: false });
    this.object = new THREE.LineSegments(new THREE.BufferGeometry(), this.material);
    this.object.frustumCulled = false;
    this.object.renderOrder = -2;
  }

  /** Replaces the links drawn; their positions are read from the ends (see `update`). */
  set(links: readonly LinkEnds[], opacity: number): void {
    this.ends = links;
    this.material.opacity = opacity;

    const colors = new Float32Array(links.length * 6);
    const color = new THREE.Color();
    links.forEach((link, index) => {
      color.set(link.color);
      colors.set([color.r, color.g, color.b, color.r, color.g, color.b], index * 6);
    });
    this.positions = new Float32Array(links.length * 6);
    const geometry = this.object.geometry;
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setDrawRange(0, links.length * 2);
    this.update();
  }

  /** Moves the lines to where their ends are now. */
  update(): void {
    const { positions, ends } = this;
    ends.forEach(({ source, target }, index) => {
      const at = index * 6;
      positions[at] = finite(source.x);
      positions[at + 1] = finite(source.y);
      positions[at + 2] = finite(source.z);
      positions[at + 3] = finite(target.x);
      positions[at + 4] = finite(target.y);
      positions[at + 5] = finite(target.z);
    });
    const attribute = this.object.geometry.getAttribute('position');
    if (attribute) attribute.needsUpdate = true;
  }

  get count(): number {
    return this.ends.length;
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.material.dispose();
  }
}

const finite = (value: number): number => (Number.isFinite(value) ? value : 0);

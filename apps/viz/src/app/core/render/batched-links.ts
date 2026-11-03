import * as THREE from 'three';

export interface LinkEnds {
  source: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
  color: string;
  /** Radius of the node the link points at: the arrowhead stops at its surface. */
  targetRadius?: number;
}

/** Segments drawn for a link: the shaft and the four barbs of its arrowhead. */
const SEGMENTS = 5;
const BARB_SPREAD = 0.45;
const MAX_BARB_SHARE = 0.35;

/**
 * Every link of a big graph as one set of line segments, drawn in a single call: a link of its own costs a draw call,
 * which is what makes thousands of them slow. Lines have no thickness; an arrowhead at the end of each shows which way
 * the link goes (from the user to what it uses).
 */
export class BatchedLinks {
  readonly object: THREE.LineSegments;
  private readonly material: THREE.LineBasicMaterial;
  private ends: readonly LinkEnds[] = [];
  private positions = new Float32Array(0);
  private arrowLength = 0;

  constructor() {
    this.material = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 1, depthWrite: false });
    this.object = new THREE.LineSegments(new THREE.BufferGeometry(), this.material);
    this.object.frustumCulled = false;
    this.object.renderOrder = -2;
  }

  /** Replaces the links drawn; `arrowLength` is 0 for links without arrowheads. Positions are read from the ends (see `update`). */
  set(links: readonly LinkEnds[], opacity: number, arrowLength = 0): void {
    this.ends = links;
    this.arrowLength = arrowLength;
    this.material.opacity = opacity;

    const colors = new Float32Array(links.length * SEGMENTS * 6);
    const color = new THREE.Color();
    links.forEach((link, index) => {
      color.set(link.color);
      for (let vertex = 0; vertex < SEGMENTS * 2; vertex++) colors.set([color.r, color.g, color.b], (index * SEGMENTS * 2 + vertex) * 3);
    });
    this.positions = new Float32Array(links.length * SEGMENTS * 6);
    const geometry = this.object.geometry;
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setDrawRange(0, links.length * (arrowLength > 0 ? SEGMENTS : 1) * 2);
    this.update();
  }

  /** Moves the lines to where their ends are now. */
  update(): void {
    const { positions, ends, arrowLength } = this;
    const stride = SEGMENTS * 6;
    ends.forEach((link, index) => {
      const at = index * stride;
      const [sx, sy, sz] = [finite(link.source.x), finite(link.source.y), finite(link.source.z)];
      const [tx, ty, tz] = [finite(link.target.x), finite(link.target.y), finite(link.target.z)];
      positions.set([sx, sy, sz, tx, ty, tz], at);
      if (arrowLength > 0) arrowhead(positions, at + 6, [sx, sy, sz], [tx, ty, tz], link.targetRadius ?? 0, arrowLength);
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

/** Writes the four barbs of an arrowhead whose tip is on the surface of the target, pointing along the link. */
function arrowhead(out: Float32Array, at: number, from: readonly number[], to: readonly number[], radius: number, length: number): void {
  const [dx, dy, dz] = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const distance = Math.hypot(dx, dy, dz);
  if (distance === 0) {
    out.fill(0, at, at + (SEGMENTS - 1) * 6);
    return;
  }
  const [ux, uy, uz] = [dx / distance, dy / distance, dz / distance];
  const back = Math.min(length, distance * MAX_BARB_SHARE);
  const reach = Math.min(radius, distance * 0.5);
  const tip = [to[0] - ux * reach, to[1] - uy * reach, to[2] - uz * reach];

  // two directions across the link, at right angles to each other
  const [px, py, pz] = Math.abs(uy) < 0.9 ? cross(ux, uy, uz, 0, 1, 0) : cross(ux, uy, uz, 1, 0, 0);
  const norm = Math.hypot(px, py, pz) || 1;
  const first = [px / norm, py / norm, pz / norm];
  const second = cross(ux, uy, uz, first[0], first[1], first[2]);

  const sides = [first, second, first.map((v) => -v), second.map((v) => -v)];
  sides.forEach((side, index) => {
    const base = at + index * 6;
    out[base] = tip[0];
    out[base + 1] = tip[1];
    out[base + 2] = tip[2];
    out[base + 3] = tip[0] - ux * back + side[0] * back * BARB_SPREAD;
    out[base + 4] = tip[1] - uy * back + side[1] * back * BARB_SPREAD;
    out[base + 5] = tip[2] - uz * back + side[2] * back * BARB_SPREAD;
  });
}

const cross = (ax: number, ay: number, az: number, bx: number, by: number, bz: number): [number, number, number] => [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];

const finite = (value: number): number => (Number.isFinite(value) ? value : 0);

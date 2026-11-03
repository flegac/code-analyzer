import * as THREE from 'three';

import { type Vec, bundledCurve } from './link-curve';

export interface LinkEnds {
  source: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
  color: string;
  /** Radius of the nodes at the ends: particles run between their surfaces. */
  sourceRadius?: number;
  targetRadius?: number;
  /** The middle of the clusters the link goes through: it is drawn as a curve pulled towards them. */
  bends?: readonly Vec[];
  /** How far the curve is pulled towards the bends, from 0 (straight) to 1. */
  tension?: number;
  /** Where the link is now, as points `x y z` one after another: kept up to date by `BatchedLinks.update`. */
  curve?: Float32Array;
}

/** Pieces a curved link is drawn in. */
export const CURVE_SEGMENTS = 16;

const segmentsOf = (link: LinkEnds): number => ((link.bends?.length ?? 0) > 0 && (link.tension ?? 0) > 0 ? CURVE_SEGMENTS : 1);

/**
 * Every link of a big graph as one set of line segments, drawn in a single call: a link of its own costs a draw call,
 * which is what makes thousands of them slow. Lines have no thickness; the direction is shown by particles (see
 * `BatchedParticles`). A link that goes through clusters is a curve of a few segments, pulled towards their middle.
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

    const segments = links.reduce((sum, link) => sum + segmentsOf(link), 0);
    const colors = new Float32Array(segments * 6);
    const color = new THREE.Color();
    let at = 0;
    for (const link of links) {
      color.set(link.color);
      for (let piece = 0; piece < segmentsOf(link); piece++) {
        colors.set([color.r, color.g, color.b, color.r, color.g, color.b], at);
        at += 6;
      }
      link.curve = new Float32Array((segmentsOf(link) + 1) * 3);
    }
    this.positions = new Float32Array(segments * 6);
    const geometry = this.object.geometry;
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setDrawRange(0, segments * 2);
    this.update();
  }

  /** Moves the lines to where their ends are now. */
  update(): void {
    const { positions, ends } = this;
    let at = 0;
    for (const link of ends) {
      const { source, target } = link;
      const from = { x: finite(source.x), y: finite(source.y), z: finite(source.z) };
      const to = { x: finite(target.x), y: finite(target.y), z: finite(target.z) };
      const segments = segmentsOf(link);
      const points = segments === 1 ? [from, to] : bundledCurve(from, to, link.bends ?? [], link.tension ?? 0, segments);
      points.forEach((point, index) => link.curve?.set([point.x, point.y, point.z], index * 3));
      for (let piece = 0; piece < segments; piece++) {
        const a = points[piece];
        const b = points[piece + 1];
        positions[at] = a.x;
        positions[at + 1] = a.y;
        positions[at + 2] = a.z;
        positions[at + 3] = b.x;
        positions[at + 4] = b.y;
        positions[at + 5] = b.z;
        at += 6;
      }
    }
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

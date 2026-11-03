import * as THREE from 'three';

import type { LinkEnds } from './batched-links';

const MAX_POINTS = 8000;
const FULL_TURN_MS = 3000;
/** Size of a dot on the screen, whatever the distance: they stay visible when zoomed out. */
const PARTICLE_PX = 4;

const finite = (value: number): number => (Number.isFinite(value) ? value : 0);

/** Dots running from the user to the used along every link, drawn as one set of points in a single call. */
export class BatchedParticles {
  readonly object: THREE.Points;
  private readonly material: THREE.PointsMaterial;
  private ends: readonly LinkEnds[] = [];
  private perLink = 0;
  private positions = new Float32Array(0);

  constructor() {
    this.material = new THREE.PointsMaterial({ vertexColors: true, size: PARTICLE_PX, sizeAttenuation: false, transparent: true, depthWrite: false });
    this.object = new THREE.Points(new THREE.BufferGeometry(), this.material);
    this.object.frustumCulled = false;
    this.object.renderOrder = -1;
  }

  /** Replaces the links followed: `perLink` dots on each (fewer when they would be too many). */
  set(links: readonly LinkEnds[], perLink: number): void {
    this.ends = links;
    this.perLink = links.length === 0 ? 0 : Math.min(Math.floor(perLink), Math.floor(MAX_POINTS / links.length));
    const count = links.length * this.perLink;
    this.positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const color = new THREE.Color();
    links.forEach((link, index) => {
      color.set(link.color);
      for (let dot = 0; dot < this.perLink; dot++) colors.set([color.r, color.g, color.b], (index * this.perLink + dot) * 3);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.object.geometry.dispose();
    this.object.geometry = geometry;
    this.object.visible = count > 0;
  }

  /** Moves the dots along their links, `now` being a time in milliseconds. */
  update(now: number): void {
    const { positions, ends, perLink } = this;
    if (perLink === 0) return;
    const turn = (now % FULL_TURN_MS) / FULL_TURN_MS;
    ends.forEach(({ source, target, sourceRadius = 0, targetRadius = 0, curve }, index) => {
      const sx = finite(source.x);
      const sy = finite(source.y);
      const sz = finite(source.z);
      const dx = finite(target.x) - sx;
      const dy = finite(target.y) - sy;
      const dz = finite(target.z) - sz;
      const length = Math.hypot(dx, dy, dz) || 1;
      const from = Math.min(0.45, sourceRadius / length);
      const span = Math.max(0, 1 - from - Math.min(0.45, targetRadius / length));
      const phase = (index * 0.618034) % 1;
      for (let dot = 0; dot < perLink; dot++) {
        const progress = from + span * ((turn + phase + dot / perLink) % 1);
        const at = (index * perLink + dot) * 3;
        if (curve && curve.length > 6) {
          // along the curve the link is drawn as
          const pieces = curve.length / 3 - 1;
          const place = Math.min(pieces - 1e-9, progress * pieces);
          const piece = Math.floor(place);
          const share = place - piece;
          for (let axis = 0; axis < 3; axis++) positions[at + axis] = curve[piece * 3 + axis] + (curve[(piece + 1) * 3 + axis] - curve[piece * 3 + axis]) * share;
        } else {
          positions[at] = sx + dx * progress;
          positions[at + 1] = sy + dy * progress;
          positions[at + 2] = sz + dz * progress;
        }
      }
    });
    const attribute = this.object.geometry.getAttribute('position');
    if (attribute) attribute.needsUpdate = true;
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.material.dispose();
  }
}

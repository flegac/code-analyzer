import * as THREE from 'three';

/** A link the dots run along, from the surface of its source to that of its target. */
export interface ParticleEnds {
  source: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
  color: string;
  sourceRadius?: number;
  targetRadius?: number;
  /** The way the link is drawn, from border to border: the dots follow it rather than the straight line between the middles. */
  along?: (t: number, into: THREE.Vector3) => THREE.Vector3;
  /** The dots run the other way, from the target back to the source: up a reference, against its arrowhead. */
  reverse?: boolean;
}

const MAX_POINTS = 8000;
const FULL_TURN_MS = 3000;
/** Size of a dot on the screen, whatever the distance: they stay visible when zoomed out. */
const PARTICLE_PX = 4;

const finite = (value: number): number => (Number.isFinite(value) ? value : 0);

/** Dots running along every link, the way it is drawn, or up it when `reverse`; drawn as one set of points in a single call. */
export class BatchedParticles {
  readonly object: THREE.Points;
  private readonly material: THREE.PointsMaterial;
  private ends: readonly ParticleEnds[] = [];
  private perLink = 0;
  private positions = new Float32Array(0);
  private readonly spot = new THREE.Vector3();

  constructor() {
    this.material = new THREE.PointsMaterial({ vertexColors: true, size: PARTICLE_PX, sizeAttenuation: false, transparent: true, depthWrite: false });
    this.object = new THREE.Points(new THREE.BufferGeometry(), this.material);
    this.object.frustumCulled = false;
    this.object.renderOrder = -1;
  }

  /** Replaces the links followed: `perLink` dots on each (fewer when they would be too many). */
  set(links: readonly ParticleEnds[], perLink: number): void {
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

  /** Follows other ends (same number of links as the last `set`, so the dots and their colours are kept). */
  retarget(links: readonly ParticleEnds[]): void {
    if (links.length === this.ends.length) this.ends = links;
  }

  /** Moves the dots along their links, `now` being a time in milliseconds. */
  update(now: number): void {
    const { positions, ends, perLink } = this;
    if (perLink === 0) return;
    const turn = (now % FULL_TURN_MS) / FULL_TURN_MS;
    ends.forEach(({ source, target, sourceRadius = 0, targetRadius = 0, along, reverse = false }, index) => {
      const phase = (index * 0.618034) % 1;
      /** Where a dot stands along the link, `progress` being 0 at its start and 1 at its end. */
      const way = (progress: number): number => (reverse ? 1 - progress : progress);
      if (along) {
        for (let dot = 0; dot < perLink; dot++) {
          along(way((turn + phase + dot / perLink) % 1), this.spot);
          positions.set([this.spot.x, this.spot.y, this.spot.z], (index * perLink + dot) * 3);
        }
        return;
      }
      const sx = finite(source.x);
      const sy = finite(source.y);
      const sz = finite(source.z);
      const dx = finite(target.x) - sx;
      const dy = finite(target.y) - sy;
      const dz = finite(target.z) - sz;
      const length = Math.hypot(dx, dy, dz) || 1;
      const from = Math.min(0.45, sourceRadius / length);
      const span = Math.max(0, 1 - from - Math.min(0.45, targetRadius / length));
      for (let dot = 0; dot < perLink; dot++) {
        const progress = way(from + span * ((turn + phase + dot / perLink) % 1));
        const at = (index * perLink + dot) * 3;
        positions[at] = sx + dx * progress;
        positions[at + 1] = sy + dy * progress;
        positions[at + 2] = sz + dz * progress;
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

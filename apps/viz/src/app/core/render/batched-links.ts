import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';

import type { GraphNode } from '../graph/graph-node';
import { MAX_ORTHO_POINTS, followPolyline, linkPolyline } from './link-orthogonal';
import type { Route } from './link-routing';
import { type CurveStyle, DEFAULT_CURVE, type ScreenAxes, linkCurve } from './link-span';

export interface LinkEnds {
  source: GraphNode;
  target: GraphNode;
  color: string;
  /** How far aside the link is bent, out of the way of the cards (see `LinkRouter`). */
  route?: Route;
  /** What tells the link apart (see `linkId`), for picking it. */
  id?: string;
  /** The relation the link stands for: only links of the same relation and way share a path. */
  relation?: string;
}

/** Segments a curved link is drawn with: enough for a Bézier to read as smooth at the width of a line. */
export const CURVE_SEGMENTS = 20;

/**
 * Every link of a graph as one set of segments, drawn in a single call: a link of its own costs a draw call, which is
 * what makes thousands of them slow. A segment is as wide on screen however far it is (a few pixels), so that a link
 * never thins out of sight, and runs from the border of what it leaves (the row of its key, on a table card) to the
 * border of what it reaches. Curved, a link follows a cubic Bézier leaving and reaching the cards across their sides
 * (see `linkCurve`); right-angled, it follows horizontal and vertical lines, its corners cut as arcs (see
 * `linkPolyline`); straight, it is one segment.
 */
export class BatchedLinks {
  readonly object: LineSegments2;
  private readonly material: LineMaterial;
  private ends: readonly LinkEnds[] = [];
  private positions = new Float32Array(0);
  private segments = 1;
  private curved = false;
  private unit = 1;
  private style: CurveStyle = DEFAULT_CURVE;
  private readonly curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
  private readonly point = new THREE.Vector3();
  /** The points of a right-angled link, corners and all: `MAX_ORTHO_POINTS` of them. */
  private readonly points = Array.from({ length: MAX_ORTHO_POINTS }, () => new THREE.Vector3());
  /** The same way with its ends brought back to the cards after the view turned. */
  private readonly held = Array.from({ length: MAX_ORTHO_POINTS }, () => new THREE.Vector3());

  constructor() {
    this.material = new LineMaterial({ vertexColors: true, transparent: true, opacity: 1, depthWrite: false, linewidth: 1.5, worldUnits: false });
    this.object = new LineSegments2(new LineSegmentsGeometry(), this.material);
    this.object.frustumCulled = false;
    this.object.renderOrder = -2;
  }

  /** Replaces the links drawn, `width` pixels wide, `curved` (by `style`) or straight; `unit` is the radius of a node. */
  set(links: readonly LinkEnds[], opacity: number, width = 1.5, unit = 1, curved = false, style: CurveStyle = DEFAULT_CURVE): void {
    this.ends = links;
    this.unit = unit;
    this.style = style;
    this.curved = curved;
    this.segments = curved ? CURVE_SEGMENTS : 1;
    this.material.opacity = opacity;
    this.material.linewidth = width;

    const perLink = this.segments * 6;
    const colors = new Float32Array(links.length * perLink);
    const color = new THREE.Color();
    links.forEach((link, index) => {
      color.set(link.color);
      for (let vertex = 0; vertex < this.segments * 2; vertex++) colors.set([color.r, color.g, color.b], index * perLink + vertex * 3);
    });
    this.positions = new Float32Array(links.length * perLink);
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(this.positions);
    geometry.setColors(colors);
    this.object.geometry.dispose();
    this.object.geometry = geometry;
  }

  /** Moves the segments to where their ends are now, seen along `axes`; the pixels of the view keep their width. */
  update(axes: ScreenAxes, viewport?: { width: number; height: number }): void {
    const { positions, ends, curve, point, segments, points, held } = this;
    if (viewport) this.material.resolution.set(viewport.width, viewport.height);
    ends.forEach(({ source, target, route }, index) => {
      let at = index * segments * 6;
      if (this.curved && this.style.orthogonal) {
        // keep the bends the router found, but bring the ends back to the cards: the view may have turned since
        const fresh = linkPolyline(points, source, target, axes, this.unit, route?.shape);
        const routed = route?.points;
        const count = Math.min(routed?.length ? followPolyline(points, fresh, routed, held) : fresh, segments + 1);
        const drawn = routed?.length ? held : points;
        const last = drawn[count - 1];
        for (let step = 0; step + 1 < count; step++) {
          const [from, to] = [drawn[step], drawn[step + 1]];
          positions.set([from.x, from.y, from.z, to.x, to.y, to.z], at);
          at += 6;
        }
        // room left in the run of segments for this link: as many empty ones as it takes, at its end
        for (let step = count - 1; step < segments; step++) {
          positions.set([last.x, last.y, last.z, last.x, last.y, last.z], at);
          at += 6;
        }
        return;
      }
      linkCurve(source, target, axes, this.unit, curve, this.curved, route?.bend ?? 0, route?.twist ?? 0, this.style);
      const { v0, v3 } = curve;
      if (segments === 1) {
        positions.set([v0.x, v0.y, v0.z, v3.x, v3.y, v3.z], at);
        return;
      }
      // each segment from where the last one ended: the line is unbroken
      positions.set([v0.x, v0.y, v0.z], at);
      for (let step = 1; step <= segments; step++) {
        curve.getPoint(step / segments, point);
        positions.set([point.x, point.y, point.z], at + 3);
        if (step < segments) positions.set([point.x, point.y, point.z], at + 6);
        at += 6;
      }
    });
    const start = this.object.geometry.getAttribute('instanceStart') as THREE.InterleavedBufferAttribute | undefined;
    if (start) start.data.needsUpdate = true;
  }

  /** Where the link `index` is, `t` of the way along it (0 at its start, 1 at its end), as last drawn. */
  pointAt(index: number, t: number, into: THREE.Vector3): THREE.Vector3 {
    const { positions, segments } = this;
    const at = index * segments * 6;
    if (at + 6 > positions.length) return into.set(0, 0, 0);
    const span = (step: number): number => {
      const from = at + step * 6;
      return Math.hypot(positions[from + 3] - positions[from], positions[from + 4] - positions[from + 1], positions[from + 5] - positions[from + 2]);
    };
    let total = 0;
    for (let step = 0; step < segments; step++) total += span(step);
    let left = Math.max(0, Math.min(1, t)) * total;
    for (let step = 0; step < segments; step++) {
      const length = span(step);
      const from = at + step * 6;
      if (left <= length || step === segments - 1) {
        const share = length > 1e-9 ? Math.max(0, Math.min(1, left / length)) : 0;
        return into.set(
          positions[from] + (positions[from + 3] - positions[from]) * share,
          positions[from + 1] + (positions[from + 4] - positions[from + 1]) * share,
          positions[from + 2] + (positions[from + 5] - positions[from + 2]) * share,
        );
      }
      left -= length;
    }
    return into.set(positions[at], positions[at + 1], positions[at + 2]);
  }

  /**
   * The link whose line is nearest the pointer (`ndc`, in the coordinates of the view), within `reach` pixels, as last
   * drawn: its index and how far it is, or null when none is near enough.
   */
  pick(ndc: { x: number; y: number }, camera: THREE.Camera, viewport: { width: number; height: number }, reach: number): { id: string; distance: number } | null {
    const { positions, segments, ends } = this;
    const [px, py] = [((ndc.x + 1) / 2) * viewport.width, ((1 - ndc.y) / 2) * viewport.height];
    const [a, b] = [new THREE.Vector3(), new THREE.Vector3()];
    const screen = (at: number, into: THREE.Vector3): boolean => {
      into.set(positions[at], positions[at + 1], positions[at + 2]).project(camera);
      into.x = ((into.x + 1) / 2) * viewport.width;
      into.y = ((1 - into.y) / 2) * viewport.height;
      return into.z > -1 && into.z < 1;
    };
    let best: { id: string; distance: number } | null = null;
    ends.forEach((link, index) => {
      if (link.id === undefined) return;
      for (let step = 0; step < segments; step++) {
        const from = (index * segments + step) * 6;
        if (from + 6 > positions.length || !screen(from, a) || !screen(from + 3, b)) continue;
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        const length2 = dx * dx + dy * dy;
        const along = length2 > 1e-9 ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / length2)) : 0;
        const distance = Math.hypot(px - (a.x + dx * along), py - (a.y + dy * along));
        if (distance <= reach && (best === null || distance < best.distance)) best = { id: link.id, distance };
      }
    });
    return best;
  }

  get count(): number {
    return this.ends.length;
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.material.dispose();
  }
}

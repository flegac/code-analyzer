import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';

import type { GraphNode } from '../graph/graph-node';
import type { Route } from './link-routing';
import { type CurveStyle, DEFAULT_CURVE, type ScreenAxes, linkCurve } from './link-span';

export interface LinkEnds {
  source: GraphNode;
  target: GraphNode;
  color: string;
  /** How far aside the link is bent, out of the way of the cards (see `LinkRouter`). */
  route?: Route;
}

/** Segments a curved link is drawn with: enough for a Bézier to read as smooth at the width of a line. */
export const CURVE_SEGMENTS = 20;

/**
 * Every link of a graph as one set of segments, drawn in a single call: a link of its own costs a draw call, which is
 * what makes thousands of them slow. A segment is as wide on screen however far it is (a few pixels), so that a link
 * never thins out of sight, and runs from the border of what it leaves (the row of its key, on a table card) to the
 * border of what it reaches. Curved, a link follows a cubic Bézier leaving and reaching the cards across their sides
 * (see `linkCurve`), cut into `CURVE_SEGMENTS` segments; straight, it is one segment.
 */
export class BatchedLinks {
  readonly object: LineSegments2;
  private readonly material: LineMaterial;
  private ends: readonly LinkEnds[] = [];
  private positions = new Float32Array(0);
  /** The four points of the curve of each link, as last drawn. */
  private controls = new Float32Array(0);
  private segments = 1;
  private curved = false;
  private unit = 1;
  private style: CurveStyle = DEFAULT_CURVE;
  private readonly curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
  private readonly point = new THREE.Vector3();
  private readonly reader = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());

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
    this.controls = new Float32Array(links.length * 12);
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(this.positions);
    geometry.setColors(colors);
    this.object.geometry.dispose();
    this.object.geometry = geometry;
  }

  /** Moves the segments to where their ends are now, seen along `axes`; the pixels of the view keep their width. */
  update(axes: ScreenAxes, viewport?: { width: number; height: number }): void {
    const { positions, controls, ends, curve, point, segments } = this;
    if (viewport) this.material.resolution.set(viewport.width, viewport.height);
    ends.forEach(({ source, target, route }, index) => {
      linkCurve(source, target, axes, this.unit, curve, this.curved, route?.bend ?? 0, route?.twist ?? 0, this.style);
      const { v0, v1, v2, v3 } = curve;
      controls.set([v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z, v3.x, v3.y, v3.z], index * 12);
      let at = index * segments * 6;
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
    const { controls, reader } = this;
    const at = index * 12;
    if (at + 12 > controls.length) return into.set(0, 0, 0);
    reader.v0.fromArray(controls, at);
    reader.v1.fromArray(controls, at + 3);
    reader.v2.fromArray(controls, at + 6);
    reader.v3.fromArray(controls, at + 9);
    return reader.getPoint(t, into);
  }

  get count(): number {
    return this.ends.length;
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.material.dispose();
  }
}

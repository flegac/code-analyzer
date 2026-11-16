import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';

import type { GraphNode } from '../graph/graph-node';
import { type ScreenAxes, linkSpan } from './link-span';

export interface LinkEnds {
  source: GraphNode;
  target: GraphNode;
  color: string;
}

/**
 * Every link of a graph as one set of segments, drawn in a single call: a link of its own costs a draw call, which is
 * what makes thousands of them slow. A segment is as wide on screen however far it is (a few pixels), so that a link
 * never thins out of sight, and runs from the border of what it leaves (the row of its key, on a table card) to the
 * border of what it reaches.
 */
export class BatchedLinks {
  readonly object: LineSegments2;
  private readonly material: LineMaterial;
  private ends: readonly LinkEnds[] = [];
  private positions = new Float32Array(0);
  private unit = 1;
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();

  constructor() {
    this.material = new LineMaterial({ vertexColors: true, transparent: true, opacity: 1, depthWrite: false, linewidth: 1.5, worldUnits: false });
    this.object = new LineSegments2(new LineSegmentsGeometry(), this.material);
    this.object.frustumCulled = false;
    this.object.renderOrder = -2;
  }

  /** Replaces the links drawn, `width` pixels wide; `unit` is the radius of a node. */
  set(links: readonly LinkEnds[], opacity: number, width = 1.5, unit = 1): void {
    this.ends = links;
    this.unit = unit;
    this.material.opacity = opacity;
    this.material.linewidth = width;

    const colors = new Float32Array(links.length * 6);
    const color = new THREE.Color();
    links.forEach((link, index) => {
      color.set(link.color);
      colors.set([color.r, color.g, color.b, color.r, color.g, color.b], index * 6);
    });
    this.positions = new Float32Array(links.length * 6);
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(this.positions);
    geometry.setColors(colors);
    this.object.geometry.dispose();
    this.object.geometry = geometry;
  }

  /** Moves the segments to where their ends are now, seen along `axes`; the pixels of the view keep their width. */
  update(axes: ScreenAxes, viewport?: { width: number; height: number }): void {
    const { positions, ends, from, to } = this;
    if (viewport) this.material.resolution.set(viewport.width, viewport.height);
    ends.forEach(({ source, target }, index) => {
      linkSpan(source, target, axes, this.unit, from, to);
      positions.set([from.x, from.y, from.z, to.x, to.y, to.z], index * 6);
    });
    const start = this.object.geometry.getAttribute('instanceStart') as THREE.InterleavedBufferAttribute | undefined;
    if (start) start.data.needsUpdate = true;
  }

  get count(): number {
    return this.ends.length;
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.material.dispose();
  }
}

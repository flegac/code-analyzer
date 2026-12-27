import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';

import type { GraphNode } from '../../graph/model/graph-node';
import { drawnUpTo, treeVertices } from './link-gathered-way';
import { MAX_ORTHO_POINTS, followPolyline, linkPolyline } from './link-orthogonal';
import type { Route } from './link-routing-model';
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
  /** Run the gradient the other way: bright at the start, dim at the end. */
  reverse?: boolean;
  /** Sharpen the gradient (the Data Vault view): fainter at its dim end, the strength gathered near the bright one. */
  steep?: boolean;
}

/** What the curve of a link depends on: where its ends stand and how big they are, its bend, and the view when it matters. */
function curveKey(source: GraphNode, target: GraphNode, route: Route | undefined, axes: ScreenAxes): number[] {
  const [a, b] = [source.meshes?.cardExtent?.(), target.meshes?.cardExtent?.()];
  const key = [source.x, source.y, source.z, target.x, target.y, target.z, route?.bend ?? 0, route?.twist ?? 0, a?.width ?? 0, a?.height ?? 0, b?.width ?? 0, b?.height ?? 0];
  // the way it bends, held in the scene
  if (route?.side) key.push(route.side.x, route.side.y, route.side.z);
  // the view too, when the curve depends on it: a card faces the camera, the link meets it on a side facing it; a bend
  // not held in the scene goes to the left on the screen
  if (a || b || (!route?.side && ((route?.bend ?? 0) !== 0 || (route?.twist ?? 0) !== 0))) key.push(axes.right.x, axes.right.y, axes.right.z, axes.up.x, axes.up.y, axes.up.z);
  return key;
}

const sameKey = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((value, index) => value === b[index]);

/** Segments a curved link is drawn with: enough for a Bézier to read as smooth at the width of a line. */
export const CURVE_SEGMENTS = 20;
/** Segments a link that may run in a tree is drawn with: its way (straight lines and tight turns) has some 8 points, rarely more than 30. */
export const TREE_SEGMENTS = 48;
/** How faint a link is at the end of its gradient: the other end is at full strength, so the way it runs reads by the colour alone. */
export const SOURCE_SHARE = 0.08;
/** How faint a steep link is at its dim end (see `LinkEnds.steep`). */
export const STEEP_SHARE = 0.02;
/** How sharply a steep link gathers its strength near its bright end: the power its progress is raised to. */
export const STEEP_POWER = 2.2;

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
  private colors = new Float32Array(0);
  /** Where the segments of each link start, and how many it has. */
  private starts: Int32Array = new Int32Array(0);
  private counts: Int32Array = new Int32Array(0);
  /** The colour of each link, at full strength. */
  private tints: THREE.Color[] = [];
  private curved = false;
  private unit = 1;
  private style: CurveStyle = DEFAULT_CURVE;
  private readonly curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
  private readonly point = new THREE.Vector3();
  /** The points of a right-angled link, corners and all: `MAX_ORTHO_POINTS` of them. */
  private readonly points = Array.from({ length: MAX_ORTHO_POINTS }, () => new THREE.Vector3());
  /** The same way with its ends brought back to the cards after the view turned. */
  private readonly held = Array.from({ length: MAX_ORTHO_POINTS }, () => new THREE.Vector3());
  /**
   * What each link was last drawn from: the way of its tree and where its drawing started on it, or what its curve
   * depends on (its ends, its bend, the view). The same again, its segments stand as they are: nothing is written.
   */
  private shown: { gathered?: unknown; cut: number; slots?: unknown; key: number[] }[] = [];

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
    this.material.opacity = opacity;
    this.material.linewidth = width;

    this.tints = links.map((link) => new THREE.Color(link.color));
    this.layout(this.wanted());
  }

  /** The segments each link needs now: one straight; enough for a Bézier curved; enough for its turns in a tree. */
  private wanted(): Int32Array {
    return Int32Array.from(this.ends, ({ route }) => (!this.curved ? 1 : route?.gathered && route.gathered.points.length >= 2 ? TREE_SEGMENTS : CURVE_SEGMENTS));
  }

  /** Makes room for `counts` segments per link, each coloured evenly along its gradient. */
  private layout(counts: Int32Array): void {
    this.counts = counts;
    this.starts = new Int32Array(counts.length);
    let total = 0;
    counts.forEach((count, index) => {
      this.starts[index] = total;
      total += count;
    });
    this.colors = new Float32Array(total * 6);
    this.ends.forEach((_, index) => this.paint(index, (step, count) => step / count));
    this.positions = new Float32Array(total * 6);
    this.shown = counts.length > 0 ? Array.from(counts, () => ({ cut: NaN, key: [] })) : [];
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(this.positions);
    geometry.setColors(this.colors);
    this.object.geometry.dispose();
    this.object.geometry = geometry;
  }

  /**
   * Colours the segments of the link `index` along its gradient: `progress` tells where the end `step` (of `count`) of
   * its segments stands in it, 0 at its source, 1 at its target.
   */
  private paint(index: number, progress: (step: number, count: number) => number): void {
    const link = this.ends[index];
    const color = this.tints[index];
    const count = this.counts[index];
    const at = this.starts[index] * 6;
    for (let vertex = 0; vertex < count * 2; vertex++) {
      // a segment holds its two ends: vertex 2n is its start, 2n+1 its end, one step further along the link
      const step = Math.floor(vertex / 2) + (vertex % 2);
      const along = progress(step, count);
      const share = shareAt(link.reverse ? 1 - along : along, link.steep === true);
      this.colors.set([color.r * share, color.g * share, color.b * share], at + vertex * 3);
    }
  }

  /** Moves the segments to where their ends are now, seen along `axes`; the pixels of the view keep their width. */
  update(axes: ScreenAxes, viewport?: { width: number; height: number }): void {
    // a link that came into a tree, or left it, needs other room: the segments are laid out again (seldom: when the trees change)
    const wanted = this.wanted();
    if (wanted.some((count, index) => count !== this.counts[index])) this.layout(wanted);
    const { positions, ends, curve, point, points, held } = this;
    if (viewport) this.material.resolution.set(viewport.width, viewport.height);
    // each piece of a tree of links is drawn once, by the first link running along it: the others stop where it starts
    const drawn = new Set<string>();
    let [painted, moved] = [false, false];
    ends.forEach(({ source, target, route }, index) => {
      const segments = this.counts[index];
      let at = this.starts[index] * 6;
      const gathered = this.curved ? route?.gathered : undefined;
      const shown = this.shown[index];
      if (gathered && gathered.points.length >= 2) {
        // a link of a tree runs through the points of its way, dense where it turns, each coloured by where it stands
        // from the common end: each piece of the tree has one place and one colour, whichever link draws it
        const cut = drawnUpTo(gathered, drawn);
        // the same way, drawn from the same place: its segments stand already (a way is made anew whenever it changes)
        if (shown.gathered === gathered && shown.cut === cut) return;
        [shown.gathered, shown.cut, shown.key] = [gathered, cut, []];
        moved = true;
        const { points: through, progress } = treeVertices(gathered, cut, segments);
        const last = through[through.length - 1];
        for (let step = 0; step < segments; step++) {
          const [from, to] = step + 1 < through.length ? [through[step], through[step + 1]] : [last, last];
          positions.set([from.x, from.y, from.z, to.x, to.y, to.z], at);
          at += 6;
        }
        this.paint(index, (step) => progress[Math.min(step, progress.length - 1)]);
        painted = true;
        return;
      }
      shown.gathered = undefined;
      if (this.curved && this.style.orthogonal) {
        moved = true;
        // keep the bends the router found, but bring the ends back to the cards: the view may have turned since
        const fresh = linkPolyline(points, source, target, axes, this.unit, route?.shape);
        const routed = route?.points;
        const count = Math.min(routed?.length ? followPolyline(points, fresh, routed, held) : fresh, segments + 1);
        const way = routed?.length ? held : points;
        const last = way[count - 1];
        for (let step = 0; step + 1 < count; step++) {
          const [from, to] = [way[step], way[step + 1]];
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
      // the same ends, bend and view as last time (cards turn to face the camera): the curve stands as it is
      const key = curveKey(source, target, route, axes);
      if (shown.slots === route?.slots && sameKey(shown.key, key)) return;
      [shown.slots, shown.key] = [route?.slots, key];
      moved = true;
      linkCurve(source, target, axes, this.unit, curve, this.curved, route?.bend ?? 0, route?.twist ?? 0, this.style, route?.slots, route?.side);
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
    if (start && moved) start.data.needsUpdate = true;
    const colorStart = this.object.geometry.getAttribute('instanceColorStart') as THREE.InterleavedBufferAttribute | undefined;
    if (painted && colorStart) colorStart.data.needsUpdate = true;
  }

  /** Where the link `index` is, `t` of the way along it (0 at its start, 1 at its end), as last drawn. */
  pointAt(index: number, t: number, into: THREE.Vector3): THREE.Vector3 {
    const { positions } = this;
    const [segments, at] = [this.counts[index] ?? 0, (this.starts[index] ?? 0) * 6];
    if (segments === 0 || at + 6 > positions.length) return into.set(0, 0, 0);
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
    const { positions, ends } = this;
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
      for (let step = 0; step < this.counts[index]; step++) {
        const from = (this.starts[index] + step) * 6;
        if (from + 6 > positions.length || !screen(from, a) || !screen(from + 3, b)) continue;
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        const length2 = dx * dx + dy * dy;
        if (length2 < 1e-12) continue;
        const along = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / length2));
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

/** How strong a link is at `progress` of its gradient (0: its faint end, 1: full strength). */
function shareAt(progress: number, steep: boolean): number {
  const along = Math.max(0, Math.min(1, progress));
  return steep ? STEEP_SHARE + (1 - STEEP_SHARE) * along ** STEEP_POWER : SOURCE_SHARE + (1 - SOURCE_SHARE) * along;
}

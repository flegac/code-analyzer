import * as THREE from 'three';

import type { GraphNode } from '../../graph/model/graph-node';
import { MAX_ORTHO_POINTS, linkPolyline } from './link-orthogonal';
import { type CurveStyle, DEFAULT_CURVE, type ScreenAxes, leftOf } from './link-span';
import { spreadLinkSlots } from './link-slots';
import { exitPaths } from './link-exits';
import { type Bundles, DEFAULT_BUNDLE } from './link-gather-model';
import { bundleLinks, carryOver } from './link-gather';
import { bundleWays } from './link-gather-ways';
import { relaxBundles } from './link-gather-relax';
import type { GatheredWay } from './link-gathered-way';
import { type Route, type RoutedEnds } from './link-routing-model';
import { type Detours, routeBends } from './link-bends';
import { routeShapes } from './link-shapes';

/** The router of the links of a view over time. */

/** True when the screen axes have turned enough for the cards to stand otherwise across the links. */
export function axesMoved(a: ScreenAxes, b: ScreenAxes, tolerance = 0.9995): boolean {
  return a.right.dot(b.right) < tolerance || a.up.dot(b.up) < tolerance;
}

/** A number that changes when any of `nodes` moves or is drawn at another size. */
export function layoutSignature(nodes: readonly GraphNode[]): number {
  let sum = 0;
  nodes.forEach((node, index) => {
    const extent = node.meshes?.cardExtent?.();
    const weight = 1 + (index % 97) * 0.013;
    sum += weight * ((Number.isFinite(node.x) ? node.x : 0) * 1.31 + (Number.isFinite(node.y) ? node.y : 0) * 1.73 + (Number.isFinite(node.z) ? node.z : 0) * 2.17 + (extent ? extent.width * 0.7 + extent.height * 0.9 : 0));
  });
  return sum;
}

/**
 * How long the trees may settle each frame, in milliseconds: many links and cards take more than a frame for one step,
 * which then goes on over the next frames; the view keeps turning smoothly meanwhile.
 */
const SETTLE_MS_PER_FRAME = 6;

/** How long the ways round what is in their way may be looked for each frame, in milliseconds. */
const DETOUR_MS_PER_FRAME = 6;

/** Least time between two drawings of the trees while they settle. */
const DRAW_EVERY_MS = 100;

/** A way of a link of its own, through `points` from its source to its target, drawn as the ways of the trees are: one piece, its gradient along it. */
function wayOf(points: THREE.Vector3[], id: string): GatheredWay {
  let length = 0;
  for (let at = 1; at < points.length; at++) length += points[at].distanceTo(points[at - 1]);
  return { points, group: id, common: 'end', pieces: [{ id, to: length }], span: length };
}

/**
 * The most links of a graph laid out in space that are routed round what is in their way. The ways are worked out for
 * one angle of view and the graph is turned round and round: past this, they cost seconds for nothing.
 */
export const MOST_AVOIDING_IN_SPACE = 300;

const placed = (node: GraphNode): boolean => Number.isFinite(node.x + node.y + node.z);

/** Scratch for the way of a link, from its source to its target. */
export const way = new THREE.Vector3();

/** Least time between two routings while the cards move or the view turns. */
const ROUTE_EVERY_MS = 150;

/** Share of the way to its new bend a link goes each frame: it moves aside smoothly rather than jumping. */
const EASE = 0.2;

/** Scratch for lifting a freshly routed link into the scene; the result is kept on its route. */
const routed: THREE.Vector3[] = Array.from({ length: MAX_ORTHO_POINTS }, () => new THREE.Vector3());

/**
 * Keeps the links out of the way of the cards: routes them again (see `routeBends`) when the cards move, change size or
 * the view turns, at most every `ROUTE_EVERY_MS`, and eases each one towards its new bend.
 */
export class LinkRouter {
  private links: readonly (RoutedEnds & { route: Route })[] = [];
  private obstacles: readonly GraphNode[] = [];
  private unit = 1;
  private style: CurveStyle = DEFAULT_CURVE;
  private signature = NaN;
  private readonly axes: ScreenAxes = { right: new THREE.Vector3(), up: new THREE.Vector3() };
  private dirty = false;
  private last = -Infinity;
  /** The trees of links being settled, a step each frame, until they are cold (see `relaxBundles`). */
  private bundles: Bundles | null = null;
  /** The ways of the links from a layer to another (see `exitPaths`), and the links they were worked out for. */
  private exits: readonly (GatheredWay | null)[] = [];
  private routed: readonly (RoutedEnds & { route: Route })[] = [];
  /** When the trees were last drawn. */
  private drawn = -Infinity;
  /** The ways of the links round what is in their way, when they have one (see `routeBends`). */
  private detours: readonly (GatheredWay | null)[] = [];
  /** The links whose ways round are still to be looked for, over the next frames. */
  private pending: number[] = [];
  /** Whether a link joins a card, which turns to face the camera: the links are then routed again as the view turns. */
  private facing = false;
  /** Whether the graph lies in a plane, seen face on (see `set`). */
  private flat = true;

  /**
   * Replaces the links routed, around `obstacles`, curved by `style`; `unit` is the radius of a node. `flat`: the
   * graph lies in a plane (a data model, a Data Vault), its cards seen face on: its links are routed again as the view
   * turns. Laid out in space, a graph is turned round and round: its links keep their ways in the scene, their ends
   * alone following the cards as they turn to the camera, and nothing is routed again for a turn of the view.
   */
  set(links: readonly (RoutedEnds & { route: Route })[], obstacles: readonly GraphNode[], unit: number, style: CurveStyle = DEFAULT_CURVE, flat = true): void {
    this.links = links;
    this.flat = flat;
    // the ways round worked out, or waiting, were for the links routed before: the next routing works them out anew
    this.pending = [];
    this.detours = [];
    this.facing = links.some(({ source, target }) => [source, target].some((node) => (node.meshes?.cardExtent?.()?.width ?? 0) > 0));
    this.obstacles = obstacles;
    this.unit = unit;
    this.style = style;
    this.dirty = true;
  }

  update(axes: ScreenAxes, now: number): void {
    const { links } = this;
    // on a first opening the links come before the layout has placed their ends: a way worked out then holds no point
    if (links.length === 0 || !links.every(({ source, target }) => placed(source) && placed(target))) return;
    const signature = layoutSignature(this.obstacles);
    // right-angled links keep the way they were routed while the view turns: recomputing them on every rotation makes
    // the whole drawing jump, and is the main cost of orbiting a data model laid out in space
    // and curves between cards only: a card turns to face the camera, a link meets it on the side facing it. Between
    // plain nodes, a curve holds the way it bends in the scene: it stands still whatever the view, and is not routed again
    const turned = !this.style.orthogonal && this.facing && this.flat && axesMoved(axes, this.axes);
    const changed = this.dirty || Math.abs(signature - this.signature) > 1e-6 * Math.max(1, Math.abs(signature)) || turned;
    // new links (another view, a repaint) are routed at once; moves and turns, at most so often
    if (changed && (this.dirty || now - this.last >= ROUTE_EVERY_MS)) {
      if (this.style.orthogonal) {
        const shapes = routeShapes(links, this.obstacles, axes, this.unit, this.style);
        links.forEach(({ source, target, route }, index) => {
          route.shape = shapes[index];
          route.bend = route.target = route.twist = route.twistTarget = 0;
          // hold the way in the scene: a view turned later keeps these very points, so the arrows do not move
          const count = linkPolyline(routed, source, target, axes, this.unit, route.shape);
          route.points = routed.slice(0, count).map((point) => point.clone());
        });
      } else {
        const slots = spreadLinkSlots(links, axes, this.unit);
        links.forEach(({ route }, index) => {
          route.slots = slots[index];
        });
        const twists = new Float64Array(links.length);
        // a link with something in its way goes round it by the shortest way, turning only where it must
        const detours: Detours = { ways: [], deadline: performance.now() + DETOUR_MS_PER_FRAME, pending: [] };
        const avoid = this.flat || links.length <= MOST_AVOIDING_IN_SPACE;
        // with nothing to avoid, the links joining the same two ends are still set apart
        const bends = routeBends(links, avoid ? this.obstacles : [], axes, this.unit, this.style, twists, detours);
        this.detours = detours.ways.map((points, index) => (points && points.length >= 2 ? wayOf(points, `detour\u0000${index}`) : null));
        // the links not looked at in time get their ways over the next frames, bent meanwhile
        this.pending = detours.pending;
        links.forEach(({ source, target, route }, index) => {
          route.target = bends[index];
          route.twistTarget = twists[index];
          route.shape = null;
          // the way it bends, as the view shows it now, held in the scene from now on
          way.set(target.x - source.x, target.y - source.y, target.z - source.z);
          if (way.lengthSq() > 1e-12) route.side = leftOf(way.normalize(), axes, route.side ?? new THREE.Vector3()).clone();
        });
      }
      // the links reaching one table meet where they come close, in trees settled from here on, frame after frame
      // the links from a layer to another leave it across its border, and come into the other the same way
      this.exits = exitPaths(links, this.obstacles, axes, this.unit, this.style.orthogonal, this.style.clearance);
      this.routed = links;
      const previous = this.bundles;
      this.bundles = bundleLinks(links, this.obstacles, axes, this.unit, this.style.orthogonal, this.style.clearance, (this.style.bundle ?? DEFAULT_BUNDLE) * this.unit);
      // the trees go on from the shapes they had, following the cards that moved and the view that turned, rather than
      // starting over at every move
      carryOver(this.bundles, previous);
      this.drawBundles();
      this.drawn = now;
      this.signature = signature;
      this.axes.right.copy(axes.right);
      this.axes.up.copy(axes.up);
      this.dirty = false;
      this.last = now;
    }
    // the ways round what is in their way of the links still waiting for theirs, a few each frame
    // (of the links routed last, which the indices are of)
    if (this.pending.length > 0 && !this.style.orthogonal) {
      const waiting = this.pending.filter((index) => index < this.routed.length);
      const detours: Detours = { ways: [], deadline: performance.now() + DETOUR_MS_PER_FRAME, pending: [], only: true };
      routeBends(waiting.map((index) => this.routed[index]), this.obstacles, axes, this.unit, this.style, undefined, detours);
      const found = detours.ways.map((points, at) => [waiting[at], points] as const).filter(([, points]) => points && points.length >= 2);
      if (found.length > 0) {
        const ways = [...this.detours];
        for (const [index, points] of found) ways[index] = wayOf(points!, `detour\u0000${index}`);
        this.detours = ways;
        this.drawBundles();
      }
      this.pending = detours.pending.map((at) => waiting[at]);
    }
    // the trees settle a little each frame (a step, or part of one over many trees), their junctions moving and
    // meeting, until they are cold; drawn again now and then meanwhile, and once settled
    if (this.bundles && !this.bundles.cold) {
      relaxBundles(this.bundles, SETTLE_MS_PER_FRAME);
      if (this.bundles.cold || now - this.drawn >= DRAW_EVERY_MS) {
        this.drawBundles();
        this.drawn = now;
      }
    }
    const still = 1e-3 * this.unit;
    const ease = (now: number, target: number): number => (Math.abs(target - now) < still ? target : now + (target - now) * EASE);
    for (const route of links.map((link) => link.route)) {
      route.bend = ease(route.bend, route.target);
      route.twist = ease(route.twist ?? 0, route.twistTarget ?? 0);
    }
  }

  /** Whether the trees of links are still settling. */
  get settling(): boolean {
    return this.bundles !== null && !this.bundles.cold;
  }

  /** Gives each link its way in its tree as the trees stand now, or none. */
  private drawBundles(): void {
    const ways = this.bundles ? bundleWays(this.bundles) : [];
    // a link from a layer to another goes by its doors, whatever tree it may be in
    this.routed.forEach((link, index) => {
      link.route.gathered = this.exits[index] ?? ways[index] ?? this.detours[index] ?? undefined;
    });
  }
}

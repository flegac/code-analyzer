import { Injectable, inject } from '@angular/core';

import type { GraphLink } from '../core/graph/graph.model';
import { endpointId } from '../core/graph/graph.model';
import * as THREE from 'three';

import { BatchedLinks, type LinkEnds } from '../core/render/batched-links';
import { BatchedParticles, type ParticleEnds } from '../core/render/batched-particles';
import type { CurveStyle, ScreenAxes } from '../core/render/link-span';
import { LinkMarkers, screenAxes } from '../core/render/link-markers';
import { LinkRouter, type Route } from '../core/render/link-routing';
import type { GraphNode } from '../core/graph/graph-node';
import { GraphService } from './graph.service';

/**
 * The ends a link is drawn between instead of its own: turned round (against the flow of the data), or to a stand-in
 * (the box of a layer far from its own); else its own ends.
 */
export type LinkTarget = (source: GraphNode, target: GraphNode) => { source: GraphNode; target: GraphNode };

/** Draws the links of a big graph as thin lines, and the dots running along them, each in one call. */
@Injectable({ providedIn: 'root' })
export class BatchedLinkService {
  private readonly graphs = inject(GraphService);
  private links: BatchedLinks | null = null;
  /** The links singled out (those in error), drawn thicker over the others. */
  private heavy: BatchedLinks | null = null;
  private particles: BatchedParticles | null = null;
  private markers: LinkMarkers | null = null;
  private readonly router = new LinkRouter();
  /** Where the links end, when not at their targets (see `LinkTarget`). */
  private targetOf: LinkTarget | null = null;
  /** The bend of each link, shared by its line, its dots and its markers. */
  private routes = new WeakMap<GraphLink, Route>();

  private routeOf(link: GraphLink): Route {
    let route = this.routes.get(link);
    if (!route) this.routes.set(link, (route = { bend: 0, target: 0, twist: 0, twistTarget: 0 }));
    return route;
  }

  /** Adds the lines to the scene and keeps them on the nodes; returns a function undoing it. */
  start(): () => void {
    const links = new BatchedLinks();
    this.links = links;
    const heavy = new BatchedLinks();
    this.heavy = heavy;
    const particles = new BatchedParticles();
    this.particles = particles;
    const scene = this.graphs.graph.scene();
    const markers = new LinkMarkers();
    this.markers = markers;
    scene.add(links.object, heavy.object, particles.object, markers.object);
    const camera = this.graphs.graph.camera();
    const renderer = this.graphs.graph.renderer();
    const scratch = new THREE.Matrix4();
    const axes: ScreenAxes = { right: new THREE.Vector3(), up: new THREE.Vector3() };
    const viewport = new THREE.Vector2();
    const router = this.router;
    // the cards face the camera: where a link meets them changes as the view turns
    let frame = requestAnimationFrame(function run(now) {
      renderer.getSize(viewport);
      router.update(screenAxes(camera, scratch, axes), now);
      links.update(screenAxes(camera, scratch, axes), { width: viewport.x, height: viewport.y });
      heavy.update(axes, { width: viewport.x, height: viewport.y });
      particles.update(now);
      markers.update(camera);
      frame = requestAnimationFrame(run);
    });
    return () => {
      cancelAnimationFrame(frame);
      scene.remove(links.object, heavy.object, particles.object, markers.object);
      links.dispose();
      heavy.dispose();
      particles.dispose();
      markers.dispose();
      this.markers = null;
      this.links = null;
      this.heavy = null;
      this.particles = null;
    };
  }

  /**
   * Draws `shown`, each in the colour `colorOf` gives it, `width` pixels wide, `curved` or straight; `unit` is the radius of a
   * node. Those `heavy` tells (the links in error) are drawn `heavyWidth` pixels wide, along the same routes.
   */
  show(
    shown: readonly GraphLink[],
    colorOf: (link: GraphLink) => string,
    style: { opacity: number; particles: number; width: number; unit: number; curved?: boolean; heavyWidth?: number; curve?: CurveStyle },
    heavy: (link: GraphLink) => boolean = () => false,
  ): void {
    const ends: (LinkEnds & { route: Route })[] = [];
    const heavyEnds: (LinkEnds & { route: Route })[] = [];
    const directed: ParticleEnds[] = [];
    for (const { link, source, target } of this.drawn(shown, heavy)) {
      const end = { source, target, color: colorOf(link), route: this.routeOf(link) };
      const batch = heavy(link) ? heavyEnds : ends;
      const drawn = batch === ends ? this.links : this.heavy;
      const index = batch.push(end) - 1;
      // the dots run along the line as it is drawn, from border to border
      const along = drawn ? (t: number, into: THREE.Vector3) => drawn.pointAt(index, t, into) : undefined;
      if (link.label === 'relation') directed.push({ ...end, sourceRadius: source.read<number>('radius') ?? 0, targetRadius: target.read<number>('radius') ?? 0, along });
    }
    this.links?.set(ends, style.opacity, style.width, style.unit, style.curved ?? false, style.curve);
    this.heavy?.set(heavyEnds, style.opacity, style.heavyWidth ?? style.width, style.unit, style.curved ?? false, style.curve);
    // curved, the links go round the cards in their way and apart from those joining the same tables; straight, they are
    // not routed (nor are those drawn on their own, straight)
    const curved = style.curved ?? false;
    const all = [...ends, ...heavyEnds];
    if (!curved) for (const route of all.map((end) => end.route)) route.bend = route.target = route.twist = route.twistTarget = 0;
    this.router.set(curved ? all : [], curved ? this.graphs.nodes() : [], style.unit, style.curve);
    this.particles?.set(directed, style.particles);
  }

  /** Marks the start (a disc) and the end (an arrowhead) of `shown`, on the border of the nodes or cards they join. */
  mark(shown: readonly GraphLink[], colorOf: (link: GraphLink) => string, unit: number, opacity: number, curved = false, curve?: CurveStyle, heavy: (link: GraphLink) => boolean = () => false): void {
    const marked = this.drawn(shown, heavy).map(({ link, source, target }) => ({ source, target, color: colorOf(link), route: this.routeOf(link) }));
    this.markers?.set(marked, unit, opacity, curved, curve);
  }

  /** Sets the ends the links are drawn between when not their own (see `LinkTarget`); null: their own. Applies from the next drawing. */
  endAt(targetOf: LinkTarget | null): void {
    this.targetOf = targetOf;
  }

  /**
   * The links as they are drawn, between the nodes they join: those that reach the same stand-in (the box of a far
   * layer) from the same card are drawn once, the heavy one (in error) kept first.
   */
  private drawn(shown: readonly GraphLink[], heavy: (link: GraphLink) => boolean): { link: GraphLink; source: GraphNode; target: GraphNode }[] {
    const ordered = this.targetOf ? [...shown].sort((a, b) => Number(heavy(b)) - Number(heavy(a))) : shown;
    const seen = new Set<string>();
    const drawn: { link: GraphLink; source: GraphNode; target: GraphNode }[] = [];
    for (const link of ordered) {
      const start = this.graphs.findNode(endpointId(link.source));
      const reached = this.graphs.findNode(endpointId(link.target));
      if (!start || !reached) continue;
      const { source, target } = this.targetOf?.(start, reached) ?? { source: start, target: reached };
      // the links reaching the same stand-in from the same card are drawn once
      if (target !== reached && target !== start) {
        const key = `${source.id}\u0000${target.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
      }
      drawn.push({ link, source, target });
    }
    return drawn;
  }

  clear(): void {
    this.router.set([], [], 1);
    this.links?.set([], 1);
    this.heavy?.set([], 1);
    this.particles?.set([], 0);
  }
}

import { Injectable, inject } from '@angular/core';

import type { GraphLink } from '../core/graph/graph.model';
import { endpointId } from '../core/graph/graph.model';
import { BatchedLinks, type LinkEnds } from '../core/render/batched-links';
import { BatchedParticles } from '../core/render/batched-particles';
import { LinkMarkers } from '../core/render/link-markers';
import { GraphService } from './graph.service';

/** Draws the links of a big graph as thin lines, and the dots running along them, each in one call. */
@Injectable({ providedIn: 'root' })
export class BatchedLinkService {
  private readonly graphs = inject(GraphService);
  private links: BatchedLinks | null = null;
  private particles: BatchedParticles | null = null;
  private markers: LinkMarkers | null = null;

  /** Adds the lines to the scene and keeps them on the nodes; returns a function undoing it. */
  start(): () => void {
    const links = new BatchedLinks();
    this.links = links;
    const particles = new BatchedParticles();
    this.particles = particles;
    const scene = this.graphs.graph.scene();
    const markers = new LinkMarkers();
    this.markers = markers;
    scene.add(links.object, particles.object, markers.object);
    const camera = this.graphs.graph.camera();
    const stopTicks = this.graphs.onTick(() => links.update());
    let frame = requestAnimationFrame(function run(now) {
      particles.update(now);
      markers.update(camera);
      frame = requestAnimationFrame(run);
    });
    return () => {
      cancelAnimationFrame(frame);
      stopTicks();
      scene.remove(links.object, particles.object, markers.object);
      links.dispose();
      particles.dispose();
      markers.dispose();
      this.markers = null;
      this.links = null;
      this.particles = null;
    };
  }

  /** Draws `shown`, each in the colour `colorOf` gives it. */
  show(shown: readonly GraphLink[], colorOf: (link: GraphLink) => string, opacity: number, perLink: number): void {
    const ends: LinkEnds[] = [];
    const directed: LinkEnds[] = [];
    for (const link of shown) {
      const source = this.graphs.findNode(endpointId(link.source));
      const target = this.graphs.findNode(endpointId(link.target));
      if (!source || !target) continue;
      const end = {
        source,
        target,
        color: colorOf(link),
        sourceRadius: source.read<number>('radius') ?? 0,
        targetRadius: target.read<number>('radius') ?? 0,
      };
      ends.push(end);
      if (link.label === 'relation') directed.push(end);
    }
    this.links?.set(ends, opacity);
    this.particles?.set(directed, perLink);
  }

  /** Marks the start (a disc) and the end (an arrowhead) of `shown`, on the border of the nodes or cards they join. */
  mark(shown: readonly GraphLink[], colorOf: (link: GraphLink) => string, unit: number, opacity: number): void {
    const marked = shown.flatMap((link) => {
      const source = this.graphs.findNode(endpointId(link.source));
      const target = this.graphs.findNode(endpointId(link.target));
      return source && target ? [{ source, target, color: colorOf(link) }] : [];
    });
    this.markers?.set(marked, unit, opacity);
  }

  clear(): void {
    this.links?.set([], 1);
    this.particles?.set([], 0);
  }
}

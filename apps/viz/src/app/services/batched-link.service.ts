import { Injectable, inject } from '@angular/core';

import type { GraphLink } from '../core/graph/graph.model';
import { endpointId } from '../core/graph/graph.model';
import type { GraphNode } from '../core/graph/graph-node';
import { BatchedLinks, type LinkEnds } from '../core/render/batched-links';
import type { Vec } from '../core/render/link-curve';
import { BatchedParticles } from '../core/render/batched-particles';
import { GraphService } from './graph.service';

/** Where the curved links are pulled to: the middle of the clusters they go through. */
export interface Bundling {
  /** From 0 (straight) to 1 (through the middle of the clusters). */
  tension: number;
  bendsOf(source: GraphNode, target: GraphNode): readonly Vec[];
  /** Both ends are in the same cluster. */
  isOwn(source: GraphNode, target: GraphNode): boolean;
}

/** A link inside one cluster is pulled less than one between clusters. */
const INSIDE_SHARE = 0.5;

/** Draws the links of a big graph as thin lines, and the dots running along them, each in one call. */
@Injectable({ providedIn: 'root' })
export class BatchedLinkService {
  private readonly graphs = inject(GraphService);
  private links: BatchedLinks | null = null;
  private particles: BatchedParticles | null = null;

  /** Adds the lines to the scene and keeps them on the nodes; returns a function undoing it. */
  start(): () => void {
    const links = new BatchedLinks();
    this.links = links;
    const particles = new BatchedParticles();
    this.particles = particles;
    const scene = this.graphs.graph.scene();
    scene.add(links.object, particles.object);
    const stopTicks = this.graphs.onTick(() => links.update());
    let frame = requestAnimationFrame(function run(now) {
      particles.update(now);
      frame = requestAnimationFrame(run);
    });
    return () => {
      cancelAnimationFrame(frame);
      stopTicks();
      scene.remove(links.object, particles.object);
      links.dispose();
      particles.dispose();
      this.links = null;
      this.particles = null;
    };
  }

  /** Draws `shown`, each in the colour `colorOf` gives it. */
  show(shown: readonly GraphLink[], colorOf: (link: GraphLink) => string, opacity: number, perLink: number, bundling: Bundling | null = null): void {
    const ends: LinkEnds[] = [];
    const directed: LinkEnds[] = [];
    for (const link of shown) {
      const source = this.graphs.findNode(endpointId(link.source));
      const target = this.graphs.findNode(endpointId(link.target));
      if (!source || !target) continue;
      const bends = bundling && link.label === 'relation' ? bundling.bendsOf(source, target) : undefined;
      const end: LinkEnds = {
        source,
        target,
        color: colorOf(link),
        sourceRadius: source.read<number>('radius') ?? 0,
        targetRadius: target.read<number>('radius') ?? 0,
        ...(bends && bends.length > 0 ? { bends, tension: bundling!.tension * (bends.length === 1 && bundling!.isOwn(source, target) ? INSIDE_SHARE : 1) } : {}),
      };
      ends.push(end);
      if (link.label === 'relation') directed.push(end);
    }
    this.links?.set(ends, opacity);
    this.particles?.set(directed, perLink);
  }

  clear(): void {
    this.links?.set([], 1);
    this.particles?.set([], 0);
  }
}

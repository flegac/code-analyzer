import { Injectable, inject } from '@angular/core';

import type { GraphLink } from '../core/graph/graph.model';
import { endpointId } from '../core/graph/graph.model';
import { BatchedLinks, type LinkEnds } from '../core/render/batched-links';
import { GraphService } from './graph.service';

/** Draws the links of a big graph as thin lines in one call, in the scene of the graph. */
@Injectable({ providedIn: 'root' })
export class BatchedLinkService {
  private readonly graphs = inject(GraphService);
  private links: BatchedLinks | null = null;

  /** Adds the lines to the scene and keeps them on the nodes; returns a function undoing it. */
  start(): () => void {
    const links = new BatchedLinks();
    this.links = links;
    this.graphs.graph.scene().add(links.object);
    const stopTicks = this.graphs.onTick(() => links.update());
    return () => {
      stopTicks();
      this.graphs.graph.scene().remove(links.object);
      links.dispose();
      this.links = null;
    };
  }

  /** Draws `shown`, each in the colour `colorOf` gives it. */
  show(shown: readonly GraphLink[], colorOf: (link: GraphLink) => string, opacity: number, arrowLength = 0): void {
    const ends: LinkEnds[] = [];
    for (const link of shown) {
      const source = this.graphs.findNode(endpointId(link.source));
      const target = this.graphs.findNode(endpointId(link.target));
      if (source && target) ends.push({ source, target, color: colorOf(link), targetRadius: target.read<number>('radius') ?? 0 });
    }
    this.links?.set(ends, opacity, arrowLength);
  }

  clear(): void {
    this.links?.set([], 1);
  }
}

import { Injectable, NgZone, inject, signal } from '@angular/core';

import { GraphService } from '../../graph/services/graph.service';

const WINDOW_MS = 500;

/** How smoothly the graph is drawn: frames per second, and what a frame costs. */
@Injectable({ providedIn: 'root' })
export class PerformanceService {
  private readonly graphs = inject(GraphService);

  readonly fps = signal(0);
  readonly drawCalls = signal(0);
  readonly triangles = signal(0);

  constructor() {
    // counted outside Angular: a change detection at every frame would cost more than it measures
    inject(NgZone).runOutsideAngular(() => {
      let frames = 0;
      let since = performance.now();
      const count = (now: number) => {
        frames++;
        if (now - since >= WINDOW_MS) {
          this.fps.set(Math.round((frames * 1000) / (now - since)));
          frames = 0;
          since = now;
          if (this.graphs.ready()) {
            const { render } = this.graphs.graph.renderer().info;
            this.drawCalls.set(render.calls);
            this.triangles.set(render.triangles);
          }
        }
        requestAnimationFrame(count);
      };
      requestAnimationFrame(count);
    });
  }
}

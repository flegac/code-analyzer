import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import Stats from 'stats.js';

import { GraphService } from '../../services/graph.service';

const REFRESH_MS = 500;

@Component({
  selector: 'cv-renderer-debug',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div #fps></div>
    <div>Draw calls: {{ info().drawCalls }}</div>
    <div>Geometries: {{ info().geometries }}</div>
    <div>Textures: {{ info().textures }}</div>
    <div>Triangles: {{ info().triangles }}</div>
  `,
})
export class RendererDebug {
  private readonly graphs = inject(GraphService);
  private readonly fps = viewChild.required<ElementRef<HTMLElement>>('fps');

  protected readonly info = signal({ drawCalls: 0, geometries: 0, textures: 0, triangles: 0 });

  constructor() {
    const destroyRef = inject(DestroyRef);

    afterNextRender(() => {
      const stats = new Stats();
      stats.showPanel(0);
      Object.assign(stats.dom.style, { position: 'relative', top: 'unset', left: 'unset' });
      this.fps().nativeElement.appendChild(stats.dom);

      let frame = requestAnimationFrame(function tick() {
        stats.update();
        frame = requestAnimationFrame(tick);
      });

      const timer = setInterval(() => {
        const { memory, render } = this.graphs.graph.renderer().info;
        this.info.set({
          drawCalls: render.calls,
          geometries: memory.geometries,
          textures: memory.textures,
          triangles: render.triangles,
        });
      }, REFRESH_MS);

      destroyRef.onDestroy(() => {
        cancelAnimationFrame(frame);
        clearInterval(timer);
      });
    });
  }
}

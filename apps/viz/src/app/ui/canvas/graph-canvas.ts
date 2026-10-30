import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
} from '@angular/core';

import { SceneService } from '../../services/scene.service';

@Component({
  selector: 'cv-graph-canvas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '',
  host: { class: 'graph-canvas' },
})
export class GraphCanvas {
  constructor() {
    const scene = inject(SceneService);
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroyRef = inject(DestroyRef);

    afterNextRender(() => {
      destroyRef.onDestroy(scene.init(host));
      void scene.openDefault();
    });
  }
}

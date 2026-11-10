import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { NavigationService } from '../../services/navigation.service';

/** The rectangle being drawn with the zoom tool; the cursor follows the active tool. */
@Component({
  selector: 'cv-zoom-rectangle',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.drawing]': 'rectangle() !== null', '[attr.data-tool]': 'navigation.tool()' },
  styles: `
    :host {
      position: absolute;
      inset: 0;
      z-index: 4;
      pointer-events: none;
    }
    .frame {
      position: absolute;
      border: 1px dashed var(--accent);
      background: rgba(120, 160, 255, 0.12);
    }
  `,
  template: `
    @if (frame(); as box) {
      <div class="frame" [style.left.px]="box.left" [style.top.px]="box.top" [style.width.px]="box.width" [style.height.px]="box.height"></div>
    }
  `,
})
export class ZoomRectangle {
  protected readonly navigation = inject(NavigationService);
  protected readonly rectangle = this.navigation.rectangle;

  protected readonly frame = computed(() => {
    const rect = this.rectangle();
    if (!rect) return null;
    return { left: Math.min(rect.x0, rect.x1), top: Math.min(rect.y0, rect.y1), width: Math.abs(rect.x1 - rect.x0), height: Math.abs(rect.y1 - rect.y0) };
  });
}

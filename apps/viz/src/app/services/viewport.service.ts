import { Injectable, signal } from '@angular/core';

/** Width over height of the screen the graph is drawn on, kept in steps of a fifth so that a small resize changes nothing. */
@Injectable({ providedIn: 'root' })
export class ViewportService {
  readonly aspect = signal(1.6);

  resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.aspect.set(Math.max(0.5, Math.min(3, Math.round((width / height) * 5) / 5)));
  }
}

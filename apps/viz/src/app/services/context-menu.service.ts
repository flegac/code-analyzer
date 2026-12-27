import { Injectable, inject, signal } from '@angular/core';

import type { ActionTarget } from '../core/actions/action';
import { SelectionService } from '../scene/services/selection.service';

export interface ContextMenuState {
  readonly target: ActionTarget;
  readonly x: number;
  readonly y: number;
}

/** Opens the menu of the actions of a target where the pointer is. */
@Injectable({ providedIn: 'root' })
export class ContextMenuService {
  private readonly selection = inject(SelectionService);

  readonly state = signal<ContextMenuState | null>(null);

  /** Selects the target (the camera stays) and lists its actions at the pointer. */
  open(event: MouseEvent, target: ActionTarget): void {
    event.preventDefault();
    event.stopPropagation();
    this.selection.choose(target);
    this.state.set({ target, x: event.clientX, y: event.clientY });
  }

  close(): void {
    this.state.set(null);
  }
}

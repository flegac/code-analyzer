import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, inject } from '@angular/core';

type Handler = () => void;

/** Dispatches key handlers: `whileHeld` once per frame while pressed, `onPress` once per key press. */
@Injectable({ providedIn: 'root' })
export class KeyboardService {
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  private readonly held = new Map<string, Handler>();
  private readonly pressed = new Map<string, Handler>();
  private readonly down = new Set<string>();
  private beforeFrame: Handler = () => undefined;
  private afterFrame: Handler = () => undefined;
  private started = false;

  whileHeld(bindings: Record<string, Handler>): this {
    for (const [key, handler] of Object.entries(bindings)) this.held.set(key.toLowerCase(), handler);
    return this;
  }

  onPress(bindings: Record<string, Handler>): this {
    for (const [key, handler] of Object.entries(bindings)) this.pressed.set(key.toLowerCase(), handler);
    return this;
  }

  /** Runs around the per-frame dispatch of held keys. */
  aroundFrame(before: Handler, after: Handler): this {
    this.beforeFrame = before;
    this.afterFrame = after;
    return this;
  }

  start(): void {
    if (this.started) return;
    this.started = true;

    const onKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event.target)) return;
      const key = event.key.toLowerCase();
      if (!event.repeat) this.guarded(this.pressed.get(key));
      this.down.add(key);
    };
    const onKeyUp = (event: KeyboardEvent) => this.down.delete(event.key.toLowerCase());
    this.document.addEventListener('keydown', onKeyDown);
    this.document.addEventListener('keyup', onKeyUp);

    let frame = 0;
    const loop = () => {
      this.beforeFrame();
      for (const key of this.down) this.guarded(this.held.get(key));
      this.afterFrame();
      frame = requestAnimationFrame(loop);
    };
    loop();

    this.destroyRef.onDestroy(() => {
      cancelAnimationFrame(frame);
      this.document.removeEventListener('keydown', onKeyDown);
      this.document.removeEventListener('keyup', onKeyUp);
    });
  }

  private guarded(handler: Handler | undefined): void {
    try {
      handler?.();
    } catch (error) {
      console.error('Key handler failed', error);
    }
  }
}

/** Keys typed in a form field are text, not shortcuts. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

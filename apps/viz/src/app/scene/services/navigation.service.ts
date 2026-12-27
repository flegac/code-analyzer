import { Injectable, computed, inject, signal } from '@angular/core';
import * as THREE from 'three';

import { type Rect, type View, type Viewport, orbited, panShift, pointUnder, zoomedOnRect } from '../operations/navigation';
import { CameraService } from './camera.service';
import { GraphService } from '../../graph/services/graph.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';

export type NavigationTool = 'select' | 'orbit' | 'pan' | 'zoomBox' | 'pivot';

/** A drag shorter than this (pixels) is a click. */
const CLICK_DISTANCE = 4;
/** A node this close (pixels) to the click is the pivot; else the point of the screen plane. */
const PICK_RADIUS = 28;
const ZOOM_PADDING = 1.05;
/** Events of the left button that the active tool takes over from the graph's own controls. */
const TAKEN_OVER = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick'];

interface Controls {
  target: THREE.Vector3;
  update(): void;
}

/**
 * The mouse tools of the toolbox. "select" leaves the graph's own controls alone; the others take over the left
 * button: orbit and pan stay chosen, zooming on a rectangle and placing the pivot happen once.
 */
@Injectable({ providedIn: 'root' })
export class NavigationService {
  private readonly graphs = inject(GraphService);
  private readonly camera = inject(CameraService);
  private readonly physics = inject(PhysicsService);

  /** A flat view is seen from the front: it has no axis to turn around, and the left button moves it. */
  readonly flat = this.physics.flatView;
  readonly tool = signal<NavigationTool>('select');
  readonly pivotShown = signal(true);
  /** The pivot is only meaningful where the camera can turn around it. */
  readonly pivotVisible = computed(() => !this.flat() && this.pivotShown());
  /** The rectangle being drawn, in pixels of the view. */
  readonly rectangle = signal<Rect | null>(null);

  choose(tool: NavigationTool): void {
    if (this.flat() && (tool === 'orbit' || tool === 'pivot')) tool = 'pan';
    this.tool.set(this.tool() === tool ? 'select' : tool);
  }

  /** Listens to the view's container; returns a function removing the listeners. */
  attach(container: HTMLElement): () => void {
    const takeOver = (event: Event) => {
      if (this.tool() === 'select' || (event as MouseEvent).button !== 0) return;
      event.stopImmediatePropagation();
      if (event.type === 'pointerdown') this.drag(container, event as PointerEvent);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') this.tool.set('select');
    };
    for (const type of TAKEN_OVER) container.addEventListener(type, takeOver, true);
    window.addEventListener('keydown', escape);
    return () => {
      for (const type of TAKEN_OVER) container.removeEventListener(type, takeOver, true);
      window.removeEventListener('keydown', escape);
    };
  }

  private drag(container: HTMLElement, start: PointerEvent): void {
    const area = container.getBoundingClientRect();
    const local = (event: PointerEvent) => ({ x: event.clientX - area.left, y: event.clientY - area.top });
    const origin = local(start);
    let last = origin;
    const tool = this.tool();

    const move = (event: PointerEvent) => {
      const here = local(event);
      if (tool === 'orbit') {
        // in a plane there is nothing to orbit: dragging turns the view by moving it
        if (this.flat()) this.pan(here.x - last.x, here.y - last.y, area);
        else this.orbit(here.x - last.x, here.y - last.y);
      } else if (tool === 'pan') this.pan(here.x - last.x, here.y - last.y, area);
      else if (tool === 'zoomBox') this.rectangle.set({ x0: origin.x, y0: origin.y, x1: here.x, y1: here.y });
      last = here;
    };
    const release = (event: PointerEvent) => {
      window.removeEventListener('pointermove', move, true);
      const here = local(event);
      const moved = Math.hypot(here.x - origin.x, here.y - origin.y);
      if (tool === 'zoomBox') {
        if (moved >= CLICK_DISTANCE) this.zoomOn({ x0: origin.x, y0: origin.y, x1: here.x, y1: here.y }, area);
        this.rectangle.set(null);
        this.tool.set('select');
      } else if (tool === 'pivot') {
        if (moved < CLICK_DISTANCE) this.placePivot(here.x, here.y, area);
        this.tool.set('select');
      }
    };
    // captured on the window: the container's listeners stop the events of the tool before they bubble up
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', release, { capture: true, once: true });
  }

  private get controls(): Controls {
    return this.graphs.graph.controls() as Controls;
  }

  private viewOf(): View {
    const camera = this.graphs.graph.camera() as THREE.PerspectiveCamera;
    return { position: camera.position, target: this.controls.target, up: camera.up, fov: camera.fov };
  }

  private viewportOf(area: DOMRect): Viewport {
    return { width: area.width, height: area.height };
  }

  private orbit(dx: number, dy: number): void {
    const camera = this.graphs.graph.camera();
    const turned = orbited(this.viewOf(), dx, dy);
    camera.position.copy(turned.position);
    camera.up.copy(turned.up);
    camera.lookAt(this.controls.target);
    this.controls.update();
  }

  private pan(dx: number, dy: number, area: DOMRect): void {
    const camera = this.graphs.graph.camera();
    const shift = panShift(this.viewOf(), this.viewportOf(area), dx, dy);
    camera.position.add(shift);
    this.controls.target.add(shift);
    this.controls.update();
  }

  private zoomOn(rect: Rect, area: DOMRect): void {
    const camera = this.graphs.graph.camera();
    const zoomed = zoomedOnRect(this.viewOf(), this.viewportOf(area), rect, ZOOM_PADDING);
    camera.position.copy(zoomed.position);
    this.controls.target.copy(zoomed.target);
    camera.lookAt(zoomed.target);
    this.controls.update();
  }

  private placePivot(x: number, y: number, area: DOMRect): void {
    if (this.flat()) return;
    const picked = this.nodeNear(x, y) ?? pointUnder(this.viewOf(), this.viewportOf(area), x, y);
    this.camera.pivotOn(picked);
  }

  /** The nearest node to the pixel, when one is close enough. */
  private nodeNear(x: number, y: number): THREE.Vector3 | null {
    const graph = this.graphs.graph;
    let best: THREE.Vector3 | null = null;
    let bestDistance = PICK_RADIUS;
    for (const node of this.graphs.nodes()) {
      if (!Number.isFinite(node.x) || !Number.isFinite(node.y) || !Number.isFinite(node.z)) continue;
      const screen = graph.graph2ScreenCoords(node.x!, node.y!, node.z!);
      const distance = Math.hypot(screen.x - x, screen.y - y);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = new THREE.Vector3(node.x, node.y, node.z);
      }
    }
    return best;
  }
}

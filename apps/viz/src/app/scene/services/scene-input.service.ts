import * as THREE from 'three';
import { Injectable, inject } from '@angular/core';
import { GraphNode } from '../../graph/model/graph-node';
import { type GraphLink, linkId } from '../../graph/model/graph.model';
import { ActionService } from '../../shell/services/actions.service';
import { CameraService } from './camera.service';
import { GraphService } from '../../graph/services/graph.service';
import { KeyboardService } from '../../shell/services/keyboard.service';
import { DockService } from '../../shell/services/dock.service';
import { ACTIVITIES } from '../../shell/services/layout.service';
import { ClusterStoreService } from '../../layout/clusters/services/cluster-store.service';
import { ClusterFramesService } from '../../layout/clusters/services/cluster-frames.service';
import { ClusterNavigationService } from '../../layout/clusters/services/cluster-navigation.service';
import { ContextMenuService } from '../../shell/services/context-menu.service';
import { SelectionService } from './selection.service';
import { ClusterFocusService } from '../../layout/clusters/services/cluster-focus.service';
import { BatchedLinkService } from './batched-link.service';
import { ProjectFrameService } from './project-frame.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { VaultFoldService } from '../../views/services/vault-fold.service';

const asNode = (node: object) => node as GraphNode;

/** What the pointer and the keys do over the drawing: picking, folding, context menus, moving the camera. */
@Injectable({ providedIn: 'root' })
export class SceneInputService {
  private readonly actions = inject(ActionService);
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly projectFrames = inject(ProjectFrameService);
  private readonly batchedLinks = inject(BatchedLinkService);
  private readonly framing = inject(ClusterFramesService);
  private readonly clusterNavigation = inject(ClusterNavigationService);
  private readonly clusterStore = inject(ClusterStoreService);
  private readonly focus = inject(ClusterFocusService);
  private readonly camera = inject(CameraService);
  private readonly keyboard = inject(KeyboardService);
  private readonly dock = inject(DockService);
  private readonly selections = inject(SelectionService);
  private readonly menus = inject(ContextMenuService);
  private readonly folds = inject(VaultFoldService);

  /**
   * Listens to the pointer over the drawing and to the keys; returns a function releasing the pointer listeners.
   * `cycleTab` shows the next or previous open project.
   */
  attach(cycleTab: (step: number) => void): () => void {
    const graph = this.graphs.graph;
    const pointerOf = (event: MouseEvent) => {
      const area = graph.renderer().domElement.getBoundingClientRect();
      return { x: ((event.clientX - area.left) / area.width) * 2 - 1, y: -((event.clientY - area.top) / area.height) * 2 + 1 };
    };
    const canvas = graph.renderer().domElement;
    const onPointerMove = (event: MouseEvent) => {
      const pointer = pointerOf(event);
      canvas.style.cursor = this.framing.toggleAt(pointer) !== null || this.clusterNavigation.overName(pointer) ? 'pointer' : '';
      // turning or moving the view is not pointing at something
      if (event.buttons === 0) this.clusterNavigation.hover(pointerOf(event));
    };
    const onPointerLeave = () => this.clusterNavigation.hover(null);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerleave', onPointerLeave);
    graph.onNodeClick((node, event) => {
      const pointer = pointerOf(event);
      // the +/− buttons are over the cards: a click on one folds or opens the cluster
      if (this.pickToggle(pointer)) return;
      // the names of the clusters are over the nodes: a click on one is meant for it
      if (this.clusterNavigation.pickName(pointer)) return;
      const clicked = asNode(node);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(pointer.x, pointer.y), graph.camera());
      // the button of a card opens it where it stands: nothing is selected and the view stays
      if (clicked.meshes?.toggle?.(ray)) return;
      this.clusterStore.clear();
      this.graphs.selectedLink.set(null);
      this.camera.focusOn(clicked);
      this.graphs.select(clicked, clicked.meshes?.pick?.(ray) ?? null);
    });
    // links drawn one by one (a small graph) are picked by the graph itself
    graph.onLinkClick((link) => {
      this.graphs.select(null);
      this.graphs.selectedLink.set(linkId(link as GraphLink));
    });
    graph.onNodeRightClick((node, event) => this.menus.open(event, { kind: 'node', id: asNode(node).id }));
    graph.onBackgroundRightClick((event) => {
      const cluster = this.clusterNavigation.clusterAt(pointerOf(event));
      const project = this.projectFrames.captionAt(pointerOf(event));
      const target =
        project !== null ? ({ kind: 'project', id: project } as const) : cluster !== null ? ({ kind: 'cluster', id: cluster } as const) : this.selections.current();
      if (target) this.menus.open(event, target);
      else event.preventDefault();
    });
    graph.onBackgroundClick((event) => {
      const pointer = pointerOf(event);
      if (this.pickToggle(pointer)) return;
      if (this.clusterNavigation.pickName(pointer)) return;
      if (this.projectFrames.pickCaption(pointer)) return;
      // a line of the batched links: the link nearest the pointer is the one selected, a click elsewhere lets it go
      const link = this.batchedLinks.pickAt(pointer);
      this.graphs.selectedLink.set(link);
      if (link !== null) {
        this.graphs.select(null);
        this.graphs.selectedLink.set(link);
        return;
      }
      if (!this.clusterNavigation.pick(pointer, event.ctrlKey || event.metaKey)) this.clusterStore.clear();
    });

    this.bindKeys(cycleTab);
    return () => {
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', onPointerLeave);
    };
  }

  /** Folds or opens the cluster whose button is under the pointer; true when one was hit. */
  private pickToggle(pointer: { x: number; y: number }): boolean {
    const cluster = this.framing.toggleAt(pointer);
    if (cluster === null) return false;
    this.folds.toggle(cluster);
    this.graphs.select(null);
    return true;
  }

  /** The camera turns around the last thing picked: the node, else the cluster. */
  private pivotOnSelection(): void {
    const node = this.graphs.selected();
    if (node && Number.isFinite(node.x)) this.camera.pivotOn(node);
    else if (this.clusterStore.selected() !== null) this.clusterNavigation.pivotOnCluster(this.clusterStore.selected()!);
  }

  private bindKeys(cycleTab: (step: number) => void): void {
    const { rotationSpeed } = this.camera;
    // a plane is seen from the front: turning it would only hide the cards, so those keys do nothing there
    const spatial = (turn: () => void) => (): void => {
      if (!this.physics.flatView()) turn();
    };
    this.keyboard
      .whileHeld({
        z: spatial(() => this.camera.rotateX(-rotationSpeed)),
        s: spatial(() => this.camera.rotateX(rotationSpeed)),
        q: spatial(() => this.camera.rotateY(-rotationSpeed)),
        d: spatial(() => this.camera.rotateY(rotationSpeed)),
        a: spatial(() => this.camera.rotateZ(rotationSpeed)),
        e: spatial(() => this.camera.rotateZ(-rotationSpeed)),
      })
      .onPress({
        w: spatial(() => this.camera.alignFrontToAxis('x')),
        x: spatial(() => this.camera.alignFrontToAxis('y')),
        c: spatial(() => this.camera.alignFrontToAxis('z')),
        ' ': () => this.clusterNavigation.showAll(),
        arrowup: () => this.actions.walk('up'),
        arrowdown: () => this.actions.walk('down'),
        arrowleft: () => this.actions.walk('previous'),
        arrowright: () => this.actions.walk('next'),
        backspace: () => this.focus.up(),
        p: spatial(() => this.pivotOnSelection()),
        escape: () => this.clusterStore.clear(),
        ...Object.fromEntries(ACTIVITIES.filter((activity) => activity.key).map((activity) => [activity.key, () => this.dock.toggle(activity.id)])),
        pagedown: () => cycleTab(1),
        pageup: () => cycleTab(-1),
      })
      .aroundFrame(
        () => undefined,
        () => this.graphs.ready() && this.camera.lookAtTarget(),
      )
      .start();
  }
}

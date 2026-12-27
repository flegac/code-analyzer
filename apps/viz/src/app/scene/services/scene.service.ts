import * as THREE from 'three';

import { DOCUMENT } from '@angular/common';
import { Injectable, effect, inject, signal, untracked } from '@angular/core';

import { GraphNode } from '../../graph/model/graph-node';
import { type GraphModel, type GraphLink, endpointId, linkId } from '../../graph/model/graph.model';
import { DEFAULT_CLUSTER_STATE } from '../../views/model/cluster-state';
import type { AppliedViews, StoredView } from '../../views/operations/stored-view';
import { towardsReaders } from '../../graph/model/read-direction';
import { deepMerge } from '../../shared/util/deep-merge';
import { DEFAULT_LIBRARIES } from '../../views/operations/libraries';
import { DEFAULT_PHYSICS_CONFIG, DEFAULT_VISUAL_CONFIG } from '../../views/model/visual-config';
import { startBillboardOrientation } from '../labels/billboard';
import { ActionService } from '../../shell/services/actions.service';
import { CameraService } from './camera.service';
import { CatalogService } from '../../workspace/services/catalog.service';
import { ClusterService } from '../../layout/clusters/services/cluster.service';
import { FilterService } from '../../views/services/filter.service';
import { GraphService } from '../../graph/services/graph.service';
import { KeyboardService } from '../../shell/services/keyboard.service';
import { DockService } from '../../shell/services/dock.service';
import { ACTIVITIES, LayoutService } from '../../shell/services/layout.service';
import { LabelService } from './label.service';
import { FilterCatalogService } from '../../views/services/filter-catalog.service';
import { LayoutCatalogService } from '../../views/services/layout-catalog.service';
import { StyleProfileService } from '../../views/services/style-profile.service';
import { ClusterFisheyeService } from '../../layout/clusters/services/cluster-fisheye.service';
import { ClusterShellService } from '../../layout/clusters/services/cluster-shell.service';
import { ClusterStoreService } from '../../layout/clusters/services/cluster-store.service';
import { ClusterFramesService } from '../../layout/clusters/services/cluster-frames.service';
import { ClusterNavigationService } from '../../layout/clusters/services/cluster-navigation.service';
import { ContextMenuService } from '../../shell/services/context-menu.service';
import { NavigationService } from './navigation.service';
import { PivotMarkerService } from './pivot-marker.service';
import { PlacementStoreService } from '../../layout/placement/services/placement-store.service';
import { SelectionService } from './selection.service';
import { ClusterFocusService } from '../../layout/clusters/services/cluster-focus.service';
import { BatchedLinkService } from './batched-link.service';
import { ProjectFrameService } from './project-frame.service';
import { SphereGuideService } from './sphere-guide.service';
import { LiveService } from '../../workspace/services/live.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { RecentProjectsService } from '../../workspace/services/recent-projects.service';
import { PipelineService } from '../../views/services/pipeline.service';
import { DATABASE } from '../../graph/model/domain';
import { RenderService } from './render.service';
import { type LoadedProject, ProjectService } from '../../workspace/services/project.service';
import { type SavedTabState, TabsService } from '../../workspace/services/tabs.service';
import { ViewStoreService } from '../../views/services/view-store.service';
import { VaultFoldService } from '../../views/services/vault-fold.service';
import { VisualService } from '../../views/services/visual.service';

/** The template of each axis (placement, filter, style) a project starts with, by what it is a graph of. */
const defaultTemplate = (domain: string | null): string => (domain === DATABASE ? 'data-model' : 'structure');
/** How long the layout must stay still before the camera fits it. */
const FIT_QUIET_MS = 400;

const asNode = (node: object) => node as GraphNode;

/** The view a project was last shown with, over the defaults: settings added since it was written take their default. */
const storedView = (stored: unknown): SavedTabState | undefined => {
  const view = stored as StoredView | undefined;
  // these views are drawings of their own now, or are gone: one kept from before is opened anew
  const applied = view?.applied?.layout ?? '';
  if (applied === 'data-flow' || applied === 'interfaces' || (applied === 'structure' && view?.physics?.layout !== 'architecture')) return undefined;
  return view && {
    blocks: view.blocks ?? [],
    libraries: { ...DEFAULT_LIBRARIES, ...view.libraries },
    cluster: { ...DEFAULT_CLUSTER_STATE, ...view.cluster },
    visual: deepMerge(DEFAULT_VISUAL_CONFIG, view.visual),
    physics: deepMerge(DEFAULT_PHYSICS_CONFIG, view.physics),
    applied: view.applied,
    // a view written without saying: the tests are left out
    hideTests: view.hideTests ?? true,
  };
};

/** Orchestrates project loading, graph (re)building and the application of visual/physics settings. */
@Injectable({ providedIn: 'root' })
export class SceneService {
  private readonly actions = inject(ActionService);
  private readonly projects = inject(ProjectService);
  private readonly filter = inject(FilterService);
  private readonly graphs = inject(GraphService);
  private readonly render = inject(RenderService);
  private readonly clusters = inject(ClusterService);
  private readonly visual = inject(VisualService);
  private readonly physics = inject(PhysicsService);
  private readonly live = inject(LiveService);
  private readonly labels = inject(LabelService);
  private readonly sphereGuides = inject(SphereGuideService);
  private readonly projectFrames = inject(ProjectFrameService);
  private readonly batchedLinks = inject(BatchedLinkService);
  private readonly clusterShells = inject(ClusterShellService);
  private readonly framing = inject(ClusterFramesService);
  private readonly clusterNavigation = inject(ClusterNavigationService);
  private readonly clusterStore = inject(ClusterStoreService);
  private readonly fisheye = inject(ClusterFisheyeService);
  private readonly focus = inject(ClusterFocusService);
  private readonly camera = inject(CameraService);
  private readonly keyboard = inject(KeyboardService);
  private readonly dock = inject(DockService);
  private readonly layout = inject(LayoutService);
  private readonly tabs = inject(TabsService);
  private readonly store = inject(ViewStoreService);
  private readonly pipeline = inject(PipelineService);
  private readonly catalog = inject(CatalogService);
  private readonly layouts = inject(LayoutCatalogService);
  private readonly filters = inject(FilterCatalogService);
  private readonly styles = inject(StyleProfileService);
  private readonly document = inject(DOCUMENT);
  private readonly recents = inject(RecentProjectsService);
  private readonly selections = inject(SelectionService);
  private readonly menus = inject(ContextMenuService);
  private readonly navigation = inject(NavigationService);
  private readonly pivotMarker = inject(PivotMarkerService);
  private readonly placements = inject(PlacementStoreService);
  private readonly folds = inject(VaultFoldService);

  /** Positions to restore on the next rebuild, after switching back to a tab or opening a project shown before. */
  private lastRelation: GraphModel | null = null;
  private lastHierarchy: GraphModel | null = null;
  private pendingPositions: ReadonlyMap<string, { x: number; y: number; z: number }> | null = null;
  /** The pending positions were kept from an earlier session: the layout only needs a few steps from there. */
  private positionsKept = false;
  /** The views a project was opened with: setting them is not choosing another view, which lays the graph out afresh. */
  private openedWith: string | null = null;
  private keepTimer: ReturnType<typeof setTimeout> | undefined;
  /** Zoom to fit once the layout is stable: after a project is opened or a reset. */
  private fitWhenSettled = false;
  private fitTimer: ReturnType<typeof setTimeout> | null = null;
  /** False right after a project switch: nodes of the previous project must not lend their position. */
  private keepPrevious = true;
  readonly error = signal<string | null>(null);

  constructor() {
    // opening clusters shows a smaller graph: fit the camera on it once it has settled
    effect(() => {
      this.focus.fitRequest();
      untracked(() => (this.fitWhenSettled = true));
    });
    // another view of the code: laid out from scratch and fitted, as if it had just been opened
    effect(() => {
      const views = JSON.stringify([this.layouts.applied(), this.filters.applied()]);
      untracked(() => {
        const opening = this.openedWith === views;
        this.openedWith = null;
        if (opening || !this.graphs.ready()) return;
        this.pendingPositions = null;
        this.keepPrevious = false;
        this.fitWhenSettled = true;
        this.scheduleFit();
      });
    });
    // folded clusters belong to the vault view: another view starts with every cluster open
    effect(() => {
      if (this.physics.config().layout !== 'vault') untracked(() => this.folds.clear());
    });
    effect(() => {
      const relation = this.filter.relation();
      const hierarchy = this.filter.hierarchy();
      this.pipeline.hiddenEdgeKinds();
      if (!this.graphs.ready() || !relation || !hierarchy) return;
      untracked(() => {
        // the same nodes with other kinds of link hidden: only what is drawn changes, nothing is laid out again
        if (relation === this.lastRelation && hierarchy === this.lastHierarchy) {
          this.render.restyleLinks();
          return;
        }
        this.lastRelation = relation;
        this.lastHierarchy = hierarchy;
        this.rebuild(relation, hierarchy);
      });
    });
  }

  /** Folds or opens the cluster whose button is under the pointer; true when one was hit. */
  private pickToggle(pointer: { x: number; y: number }): boolean {
    const cluster = this.framing.toggleAt(pointer);
    if (cluster === null) return false;
    this.folds.toggle(cluster);
    this.graphs.select(null);
    return true;
  }

  /** Creates the 3D graph in `container`; returns a function releasing it. */
  init(container: HTMLElement): () => void {
    const disposeGraph = this.graphs.create(container);
    const graph = this.graphs.graph;

    graph.onEngineStop(() => {
      // a step of a graph still appearing is not the end of the layout
      // nor is a step redrawing the nodes moved to look at a cluster: their places are not those to keep
      if (this.graphs.revealing() || this.fisheye.active) return;
      this.physics.markStopped();
      this.scheduleFit();
      this.keepPositions();
    });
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
      this.clusterStore.clear();
      this.graphs.selectedLink.set(null);
      const clicked = asNode(node);
      this.camera.focusOn(clicked);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(pointer.x, pointer.y), graph.camera());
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

    const stopOrientation = startBillboardOrientation(
      () => graph.scene(),
      () => this.camera.position,
    );
    this.bindKeys();
    const stopLabels = this.labels.start();
    const stopSphereGuides = this.sphereGuides.start();
    const stopProjectFrames = this.projectFrames.start();
    const stopClusterShells = this.clusterShells.start();
    const stopBatchedLinks = this.batchedLinks.start();
    const stopNavigation = this.navigation.attach(container);
    const stopPivotMarker = this.pivotMarker.start();

    return () => {
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      stopPivotMarker();
      stopNavigation();
      stopBatchedLinks();
      this.cancelFit();
      stopClusterShells();
      stopProjectFrames();
      stopSphereGuides();
      stopLabels();
      stopOrientation();
      disposeGraph();
    };
  }

  async openDefault(): Promise<void> {
    try {
      await this.catalog.refresh();
      if (this.catalog.unreachable()) {
        this.layout.parseOpen.set(true);
        return;
      }
      const name = this.projects.startupName(this.recents.projects().map((project) => project.name));
      if (name === null) this.layout.parseOpen.set(true);
      else await this.openProject(name);
    } catch (error) {
      this.fail(error);
    }
  }

  /** Shows a project of the catalogue, in its own tab (an already open tab is just activated). */
  async openProject(id: string, title = this.catalog.find(id)?.name ?? id): Promise<void> {
    this.tabs.ensure(id, title);
    await this.show(id);
  }

  /** Shows a project read again from disk: a new analysis replaces what an open tab had loaded. */
  async openFresh(id: string): Promise<void> {
    await this.store.flush();
    const tab = this.tabs.ensure(id, this.catalog.find(id)?.name ?? id);
    tab.loaded = undefined;
    tab.saved = undefined;
    await this.show(id, true);
  }

  async openFolder(files: FileList): Promise<void> {
    try {
      const loaded = await this.projects.loadFolder(files);
      const id = `local:${loaded.project.name}`;
      const tab = this.tabs.ensure(id, loaded.project.name);
      tab.loaded = loaded;
      tab.saved = undefined;
      await this.show(id, true);
    } catch (error) {
      this.fail(error);
    }
  }

  async activateTab(id: string): Promise<void> {
    await this.show(id);
  }

  closeTab(id: string): void {
    const next = this.tabs.close(id);
    if (next) void this.show(next);
    else if (this.tabs.activeId() === null) {
      this.clear();
      this.layout.parseOpen.set(true);
    }
  }

  cycleTab(step: number): void {
    const id = this.tabs.neighbour(step);
    if (id) void this.show(id);
  }

  /** Draws the current project again: one place is worked out, from which the whole view is rebuilt. */
  restart(): void {
    this.pipeline.commitHiddenKinds();
    const relation = this.filter.relation();
    const hierarchy = this.filter.hierarchy();
    if (relation && hierarchy) this.rebuild(relation, hierarchy);
  }

  /**
   * Puts the rendering back as when the graph was opened: settings of its preset (or the defaults),
   * a new layout from scratch, and the camera fitted to the result.
   */
  resetRender(): void {
    const preset = this.tabs.active()?.loaded?.preset ?? null;
    this.applySettings(preset, undefined);
    this.pendingPositions = null;
    this.keepPrevious = false;
    this.fitWhenSettled = true;
    this.restart();
  }

  private async show(id: string, reload = false): Promise<void> {
    const tab = this.tabs.find(id);
    if (!tab) return;
    if (this.tabs.activeId() === id) {
      if (!reload) return;
    } else {
      this.leave();
    }

    let loaded: LoadedProject;
    try {
      loaded = tab.loaded ?? (await this.projects.loadNamed(id));
    } catch (error) {
      this.tabs.close(id);
      this.fail(error);
      return;
    }

    // where its nodes stood the last time it was shown, in this session or an earlier one
    const kept = tab.saved || id.startsWith('local:') ? null : await this.placements.positions(id);
    tab.loaded = loaded;
    this.store.armed.set(false);
    const stored = storedView(loaded.project.view);
    this.store.remember(id, loaded.project.view);
    this.tabs.activate(id);
    this.apply(loaded, tab.saved ?? stored, kept);
    this.syncUrl(id);
    // a data model has no files to follow
    if (id.startsWith('local:') || this.projects.domain() === DATABASE) this.live.unfollow();
    else {
      this.live.follow(id);
      this.recents.opened(id);
    }
  }

  private appliedViews(): AppliedViews {
    return { layout: this.layouts.applied(), filter: this.filters.applied(), style: this.styles.applied() };
  }

  private restoreApplied(applied: AppliedViews | undefined): void {
    this.layouts.applied.set(applied?.layout ?? null);
    this.filters.applied.set(applied?.filter ?? null);
    this.styles.applied.set(applied?.style ?? null);
  }

  /** Remembers what the active tab looks like, to restore it when the user comes back. */
  private leave(): void {
    const tab = this.tabs.active();
    if (!tab) return;
    this.keepPositions(0);
    tab.saved = {
      blocks: this.pipeline.blocks(),
      hiddenEdgeKinds: [...this.pipeline.hiddenEdgeKinds()],
      hideTests: this.pipeline.hideTests(),
      libraries: this.pipeline.libraries(),
      cluster: this.clusters.state(),
      visual: this.visual.config(),
      physics: this.physics.config(),
      applied: this.appliedViews(),
      positions: new Map(this.graphs.nodes().map((node) => [node.id, { x: node.x, y: node.y, z: node.z }] as const)),
    };
  }

  private apply({ project, preset }: LoadedProject, saved: SavedTabState | undefined, kept: ReadonlyMap<string, { x: number; y: number; z: number }> | null = null): void {
    this.applySettings(preset, saved);
    this.pendingPositions = saved?.positions ?? kept;
    this.positionsKept = !saved?.positions && kept !== null;
    this.openedWith = JSON.stringify([saved?.applied?.layout ?? null, saved?.applied?.filter ?? null]);
    this.keepPrevious = false;
    this.fitWhenSettled = true;
    this.error.set(null);
    this.pipeline.libraries.set(saved?.libraries ?? DEFAULT_LIBRARIES);
    this.restoreApplied(saved?.applied);
    if (saved) {
      this.pipeline.blocks.set(saved.blocks);
      this.pipeline.hiddenEdgeKinds.set(new Set(saved.hiddenEdgeKinds ?? []));
      this.pipeline.hideTests.set(saved.hideTests ?? true);
    }
    else this.pipeline.reset(project);
    this.projects.project.set(project);
    if (saved) this.store.armed.set(true);
    else {
      void this.applyDefaultViews().then(() => {
        this.fitWhenSettled = true;
        this.scheduleFit();
        this.store.armed.set(true);
      });
    }
  }

  /** A project opened for the first time reads as data and the operations on it: that placement, filter and style. */
  private async applyDefaultViews(): Promise<void> {
    for (const catalog of [this.layouts, this.filters, this.styles]) {
      if (!catalog.loaded()) await catalog.refresh();
      const template = defaultTemplate(this.projects.domain());
      if (catalog.entries().some((entry) => entry.id === template)) await catalog.load(template);
    }
  }

  /** Visual, physics and cluster settings: those saved with the tab, else the preset over the defaults. */
  private applySettings(preset: LoadedProject['preset'], saved: SavedTabState | undefined): void {
    if (saved) {
      // an older tab may not know the newer settings (such as the straight/right-angles/curves choice): fill them in
      this.visual.config.set(deepMerge(DEFAULT_VISUAL_CONFIG, saved.visual));
      this.physics.config.set(saved.physics);
      this.clusters.restore(saved.cluster);
    } else {
      this.visual.config.set(DEFAULT_VISUAL_CONFIG);
      this.physics.config.set(DEFAULT_PHYSICS_CONFIG);
      this.visual.patch(preset?.visuals);
      this.physics.patch(preset?.physics);
      this.visual.patch({ mesh: { size: null, color: null } });
      this.clusters.reset();
    }
    this.render.baseline();
  }

  private clear(): void {
    this.live.unfollow();
    this.projects.project.set(null);
    if (this.graphs.ready()) this.graphs.setData([], []);
  }

  private fail(error: unknown): void {
    this.error.set(error instanceof Error ? error.message : String(error));
  }

  private syncUrl(id: string): void {
    if (id.startsWith('local:')) return;
    const url = new URL(this.document.location.href);
    url.searchParams.set('project', id);
    this.document.defaultView?.history.replaceState(null, '', url);
  }

  private previousPosition(id: string): { x: number; y: number; z: number } | undefined {
    return this.pendingPositions?.get(id) ?? (this.keepPrevious ? this.graphs.findNode(id) : undefined);
  }

  private rebuild(relation: GraphModel, hierarchy: GraphModel): void {
    const project = this.pipeline.output();
    if (!project) return;

    this.graphs.select(null);
    this.cancelFit();

    const ids = new Set([...relation.nodes, ...hierarchy.nodes]);
    const nodes = [...ids].map((id) => {
      const node = new GraphNode(id, this.previousPosition(id));
      for (const label of project.labels) {
        const value = project.read(label, id);
        if (value !== null) node.write(label, value);
      }
      return node;
    });
    // d3 replaces link endpoints by node objects: give it fresh links on every rebuild
    const links = [...hierarchy.links, ...relation.links.map(towardsReaders)].map((link) => ({
      ...link,
      source: endpointId(link.source),
      target: endpointId(link.target),
    }));
    this.graphs.setData(nodes, links);
    // the nodes stand where they were: a simulation only settles them
    if (this.positionsKept) this.physics.fromKeptPositions();
    this.pendingPositions = null;
    this.positionsKept = false;
    this.keepPrevious = true;

    this.render.refresh(relation);
    this.render.simulate();
    void this.physics.landed().then(() => {
      if (this.physics.settled()) {
        this.scheduleFit();
        this.keepPositions();
      }
    });
  }

  /** Keeps where the nodes of the project shown stand, `delay` ms from now unless they move again: the next opening draws them there. */
  private keepPositions(delay = 1000): void {
    clearTimeout(this.keepTimer);
    const keep = () => {
      const id = this.tabs.serverProject();
      if (!id || !this.graphs.ready()) return;
      const positions = new Map<string, { x: number; y: number; z: number }>();
      for (const node of this.graphs.nodes()) if (Number.isFinite(node.x + node.y + node.z)) positions.set(node.id, { x: node.x, y: node.y, z: node.z });
      if (positions.size > 0) void this.placements.keepPositions(id, positions);
    };
    if (delay <= 0) keep();
    else this.keepTimer = setTimeout(keep, delay);
  }

  /** The camera fits once nothing has moved for a moment: a later rebuild or a simulation step cancels it. */
  private scheduleFit(): void {
    this.cancelFit();
    if (!this.fitWhenSettled || this.graphs.revealing()) return;
    this.fitTimer = setTimeout(() => {
      this.fitTimer = null;
      if (!this.fitWhenSettled || this.graphs.revealing()) return;
      this.fitWhenSettled = false;
      this.clusterNavigation.fitScene(400);
    }, FIT_QUIET_MS);
  }

  private cancelFit(): void {
    if (this.fitTimer !== null) clearTimeout(this.fitTimer);
    this.fitTimer = null;
  }

  /** The camera turns around the last thing picked: the node, else the cluster. */
  private pivotOnSelection(): void {
    const node = this.graphs.selected();
    if (node && Number.isFinite(node.x)) this.camera.pivotOn(node);
    else if (this.clusterStore.selected() !== null) this.clusterNavigation.pivotOnCluster(this.clusterStore.selected()!);
  }

  private bindKeys(): void {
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
        pagedown: () => this.cycleTab(1),
        pageup: () => this.cycleTab(-1),
      })
      .aroundFrame(
        () => undefined,
        () => this.graphs.ready() && this.camera.lookAtTarget(),
      )
      .start();
  }
}

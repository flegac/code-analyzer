import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';
import type { AppliedViews, StoredView } from '../../views/operations/stored-view';
import { DEFAULT_CLUSTER_STATE } from '../../views/model/cluster-state';
import { deepMerge } from '../../shared/util/deep-merge';
import { DEFAULT_LIBRARIES } from '../../views/operations/libraries';
import { DEFAULT_PHYSICS_CONFIG, DEFAULT_VISUAL_CONFIG } from '../../views/model/visual-config';
import { startBillboardOrientation } from '../labels/billboard';
import { CameraService } from './camera.service';
import { CatalogService } from '../../workspace/services/catalog.service';
import { ClusterService } from '../../layout/clusters/services/cluster.service';
import { GraphService } from '../../graph/services/graph.service';
import { LayoutService } from '../../shell/services/layout.service';
import { LabelService } from './label.service';
import { FilterCatalogService } from '../../views/services/filter-catalog.service';
import { LayoutCatalogService } from '../../views/services/layout-catalog.service';
import { StyleProfileService } from '../../views/services/style-profile.service';
import { ClusterShellService } from '../../layout/clusters/services/cluster-shell.service';
import { NavigationService } from './navigation.service';
import { PivotMarkerService } from './pivot-marker.service';
import { PlacementStoreService } from '../../layout/placement/services/placement-store.service';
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
import { VisualService } from '../../views/services/visual.service';
import { SceneGraphService } from './scene-graph.service';
import { SceneInputService } from './scene-input.service';

/** The template of each axis (placement, filter, style) a project starts with, by what it is a graph of. */
const defaultTemplate = (domain: string | null): string => (domain === DATABASE ? 'data-model' : 'structure');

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

/** The projects shown: opening them in tabs, and bringing back the settings and views of each. */
@Injectable({ providedIn: 'root' })
export class SceneService {
  private readonly projects = inject(ProjectService);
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
  private readonly camera = inject(CameraService);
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
  private readonly navigation = inject(NavigationService);
  private readonly pivotMarker = inject(PivotMarkerService);
  private readonly placements = inject(PlacementStoreService);
  private readonly drawing = inject(SceneGraphService);
  private readonly input = inject(SceneInputService);

  readonly error = signal<string | null>(null);

  /** Creates the 3D graph in `container`; returns a function releasing it. */
  init(container: HTMLElement): () => void {
    const disposeGraph = this.graphs.create(container);
    const graph = this.graphs.graph;
    graph.onEngineStop(() => this.drawing.engineStopped());
    const detachInput = this.input.attach((step) => this.cycleTab(step));
    const stopOrientation = startBillboardOrientation(
      () => graph.scene(),
      () => this.camera.position,
    );
    const stopLabels = this.labels.start();
    const stopSphereGuides = this.sphereGuides.start();
    const stopProjectFrames = this.projectFrames.start();
    const stopClusterShells = this.clusterShells.start();
    const stopBatchedLinks = this.batchedLinks.start();
    const stopNavigation = this.navigation.attach(container);
    const stopPivotMarker = this.pivotMarker.start();

    return () => {
      detachInput();
      stopPivotMarker();
      stopNavigation();
      stopBatchedLinks();
      this.drawing.cancelFit();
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

  /** Draws the current project again. */
  restart(): void {
    this.drawing.restart();
  }

  /**
   * Puts the rendering back as when the graph was opened: settings of its preset (or the defaults),
   * a new layout from scratch, and the camera fitted to the result.
   */
  resetRender(): void {
    const preset = this.tabs.active()?.loaded?.preset ?? null;
    this.applySettings(preset, undefined);
    this.drawing.startOver();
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
    this.drawing.keepPositions(0);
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
    const views = JSON.stringify([saved?.applied?.layout ?? null, saved?.applied?.filter ?? null]);
    this.drawing.open(saved?.positions ?? kept, !saved?.positions && kept !== null, views);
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
        this.drawing.fit();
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
}

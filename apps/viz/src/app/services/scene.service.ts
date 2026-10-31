import { DOCUMENT } from '@angular/common';
import { Injectable, effect, inject, signal, untracked } from '@angular/core';

import { GraphNode } from '../core/graph/graph-node';
import { type GraphLink, type GraphModel, endpointId } from '../core/graph/graph.model';
import { NodeMeshModel } from '../core/render/node-mesh';
import { DEFAULT_PHYSICS_CONFIG, DEFAULT_VISUAL_CONFIG } from '../core/visual-config';
import { startBillboardOrientation } from '../core/render/billboard';
import { CameraService } from './camera.service';
import { CatalogService } from './catalog.service';
import { FilterService } from './filter.service';
import { GraphService } from './graph.service';
import { KeyboardService } from './keyboard.service';
import { LayoutService } from './layout.service';
import { NodeAttributesService } from './node-attributes.service';
import { PhysicsService } from './physics.service';
import { PipelineService } from './pipeline.service';
import { type LoadedProject, ProjectService } from './project.service';
import { type SavedTabState, TabsService } from './tabs.service';
import { VisualService } from './visual.service';

const asNode = (node: object) => node as GraphNode;
const asLink = (link: object) => link as GraphLink;

/** Orchestrates project loading, graph (re)building and the application of visual/physics settings. */
@Injectable({ providedIn: 'root' })
export class SceneService {
  private readonly projects = inject(ProjectService);
  private readonly filter = inject(FilterService);
  private readonly graphs = inject(GraphService);
  private readonly attributes = inject(NodeAttributesService);
  private readonly visual = inject(VisualService);
  private readonly physics = inject(PhysicsService);
  private readonly camera = inject(CameraService);
  private readonly keyboard = inject(KeyboardService);
  private readonly layout = inject(LayoutService);
  private readonly tabs = inject(TabsService);
  private readonly pipeline = inject(PipelineService);
  private readonly catalog = inject(CatalogService);
  private readonly document = inject(DOCUMENT);

  /** Positions to restore on the next rebuild, after switching back to a tab. */
  private pendingPositions: ReadonlyMap<string, { x: number; y: number; z: number }> | null = null;
  /** False right after a project switch: nodes of the previous project must not lend their position. */
  private keepPrevious = true;

  readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      const relation = this.filter.relation();
      const hierarchy = this.filter.hierarchy();
      if (!this.graphs.ready() || !relation || !hierarchy) return;
      untracked(() => this.rebuild(relation, hierarchy));
    });
  }

  /** Creates the 3D graph in `container`; returns a function releasing it. */
  init(container: HTMLElement): () => void {
    const disposeGraph = this.graphs.create(container);
    const graph = this.graphs.graph;

    graph.onEngineStop(() => this.physics.markStopped());
    graph.onNodeClick((node) => {
      this.camera.focusOn(asNode(node));
      this.graphs.select(asNode(node));
    });

    const stopOrientation = startBillboardOrientation(
      () => graph.scene(),
      () => this.camera.position,
    );
    this.bindKeys();

    return () => {
      stopOrientation();
      disposeGraph();
    };
  }

  async openDefault(): Promise<void> {
    void this.catalog.refresh();
    try {
      await this.openProject(await this.projects.defaultName());
    } catch (error) {
      this.fail(error);
    }
  }

  /** Shows a project of the catalogue, in its own tab (an already open tab is just activated). */
  async openProject(id: string, title = this.catalog.find(id)?.name ?? id): Promise<void> {
    this.tabs.ensure(id, title);
    await this.show(id);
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
    else if (this.tabs.activeId() === null) this.clear();
  }

  cycleTab(step: number): void {
    const id = this.tabs.neighbour(step);
    if (id) void this.show(id);
  }

  /** Re-applies filtering and layout on the current project. */
  refresh(): void {
    const relation = this.filter.relation();
    const hierarchy = this.filter.hierarchy();
    if (relation && hierarchy) this.rebuild(relation, hierarchy);
  }

  applyPhysics(): void {
    this.physics.apply();
  }

  applyVisuals(): void {
    this.attributes.updateGroup();
    this.attributes.updateRadius();
    this.attributes.updateColor();
    this.rebuildMeshes();

    const { links } = this.visual.config();
    this.graphs.graph
      .nodeLabel((node) => this.visual.nodeTooltip(asNode(node)))
      .linkCurvature(0)
      .linkDirectionalParticles(links.particles)
      .linkDirectionalParticleWidth(links.particleWidthMultiplier * links.width)
      .linkDirectionalParticleSpeed(0.01)
      .linkWidth((link) => (asLink(link).label === 'hierarchy' ? 10 : links.width))
      .linkColor((link) => this.visual.linkColor(asLink(link)))
      .linkVisibility((link) => links.width > 0 && links[asLink(link).label].isVisible)
      .linkOpacity(links.opacity);
  }

  /** Resizes existing meshes without rebuilding them. */
  resizeNodes(): void {
    this.attributes.updateRadius();
    for (const node of this.graphs.nodes()) node.meshes?.resize(node.read<number>('radius') ?? 1);
  }

  changeMetrics(): void {
    this.attributes.updateMetrics();
    this.applyVisuals();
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

    tab.loaded = loaded;
    this.tabs.activate(id);
    this.apply(loaded, tab.saved);
    this.syncUrl(id);
  }

  /** Remembers what the active tab looks like, to restore it when the user comes back. */
  private leave(): void {
    const tab = this.tabs.active();
    if (!tab) return;
    tab.saved = {
      blocks: this.pipeline.blocks(),
      visual: this.visual.config(),
      physics: this.physics.config(),
      positions: new Map(this.graphs.nodes().map((node) => [node.id, { x: node.x, y: node.y, z: node.z }] as const)),
    };
  }

  private apply({ project, preset }: LoadedProject, saved: SavedTabState | undefined): void {
    if (saved) {
      this.visual.config.set(saved.visual);
      this.physics.config.set(saved.physics);
    } else {
      this.visual.config.set(DEFAULT_VISUAL_CONFIG);
      this.physics.config.set(DEFAULT_PHYSICS_CONFIG);
      this.visual.patch(preset?.visuals);
      this.physics.patch(preset?.physics);
      this.visual.patch({ mesh: { size: null, color: null } });
    }
    this.pendingPositions = saved?.positions ?? null;
    this.keepPrevious = false;
    this.error.set(null);
    if (saved) this.pipeline.blocks.set(saved.blocks);
    else this.pipeline.reset(project);
    this.projects.project.set(project);
  }

  private clear(): void {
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
    const links = [...hierarchy.links, ...relation.links].map((link) => ({
      ...link,
      source: endpointId(link.source),
      target: endpointId(link.target),
    }));
    this.graphs.setData(nodes, links);
    this.pendingPositions = null;
    this.keepPrevious = true;

    this.attributes.updateMetrics(relation);
    this.attributes.updateNavigation();
    this.applyVisuals();

    this.physics.patch({ isActive: true });
    this.physics.apply();
  }

  private rebuildMeshes(): void {
    this.graphs.graph.nodeThreeObject(
      (node) => new NodeMeshModel(asNode(node), this.visual, this.camera.position).group,
    );
  }

  private bindKeys(): void {
    const { rotationSpeed } = this.camera;
    this.keyboard
      .whileHeld({
        z: () => this.camera.rotateX(-rotationSpeed),
        s: () => this.camera.rotateX(rotationSpeed),
        q: () => this.camera.rotateY(-rotationSpeed),
        d: () => this.camera.rotateY(rotationSpeed),
        a: () => this.camera.rotateZ(rotationSpeed),
        e: () => this.camera.rotateZ(-rotationSpeed),
      })
      .onPress({
        w: () => this.camera.alignFrontToAxis('x'),
        x: () => this.camera.alignFrontToAxis('y'),
        c: () => this.camera.alignFrontToAxis('z'),
        ' ': () => this.camera.zoomToFit(),
        '&': () => this.layout.toggleTable(),
        '(': () => this.layout.toggleSidePanel('catalog'),
        é: () => this.layout.toggleSidePanel('pipeline'),
        '"': () => this.layout.toggleSidePanel('display'),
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

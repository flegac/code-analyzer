import { Injectable, effect, inject, signal, untracked } from '@angular/core';

import { GraphNode } from '../core/graph/graph-node';
import { type GraphLink, type GraphModel, endpointId } from '../core/graph/graph.model';
import { NodeMeshModel } from '../core/render/node-mesh';
import { startBillboardOrientation } from '../core/render/billboard';
import { CameraService } from './camera.service';
import { FilterService } from './filter.service';
import { GraphService } from './graph.service';
import { KeyboardService } from './keyboard.service';
import { LayoutService } from './layout.service';
import { NodeAttributesService } from './node-attributes.service';
import { PhysicsService } from './physics.service';
import { type LoadedProject, ProjectService } from './project.service';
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
    await this.open(() => this.projects.loadDefault());
  }

  async openFolder(files: FileList): Promise<void> {
    await this.open(() => this.projects.loadFolder(files));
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

  private async open(load: () => Promise<LoadedProject>): Promise<void> {
    try {
      const { project, preset } = await load();
      this.visual.patch(preset?.visuals);
      this.physics.patch(preset?.physics);
      this.visual.patch({ mesh: { size: null, color: null } });
      this.error.set(null);
      this.projects.project.set(project);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  private rebuild(relation: GraphModel, hierarchy: GraphModel): void {
    const project = this.projects.project();
    if (!project) return;

    this.graphs.select(null);

    const ids = new Set([...relation.nodes, ...hierarchy.nodes]);
    const nodes = [...ids].map((id) => {
      const node = new GraphNode(id, this.graphs.findNode(id));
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
        é: () => this.layout.toggleSidePanel('filter'),
        '"': () => this.layout.toggleSidePanel('settings'),
        "'": () => this.layout.toggleSidePanel('config'),
      })
      .aroundFrame(
        () => undefined,
        () => this.graphs.ready() && this.camera.lookAtTarget(),
      )
      .start();
  }
}

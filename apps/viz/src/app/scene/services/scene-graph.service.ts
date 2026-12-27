import { Injectable, effect, inject, untracked } from '@angular/core';
import { GraphNode } from '../../graph/model/graph-node';
import { type GraphModel, endpointId } from '../../graph/model/graph.model';
import { towardsReaders } from '../../graph/model/read-direction';
import { FilterService } from '../../views/services/filter.service';
import { GraphService } from '../../graph/services/graph.service';
import { FilterCatalogService } from '../../views/services/filter-catalog.service';
import { LayoutCatalogService } from '../../views/services/layout-catalog.service';
import { ClusterFisheyeService } from '../../layout/clusters/services/cluster-fisheye.service';
import { ClusterNavigationService } from '../../layout/clusters/services/cluster-navigation.service';
import { PlacementStoreService } from '../../layout/placement/services/placement-store.service';
import { ClusterFocusService } from '../../layout/clusters/services/cluster-focus.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { PipelineService } from '../../views/services/pipeline.service';
import { RenderService } from './render.service';
import { TabsService } from '../../workspace/services/tabs.service';
import { VaultFoldService } from '../../views/services/vault-fold.service';

type Position = { x: number; y: number; z: number };

/** How long the layout must stay still before the camera fits it. */
const FIT_QUIET_MS = 400;

/** The graph drawn from the filtered relations: its nodes, where they stand, and the camera fitting them once still. */
@Injectable({ providedIn: 'root' })
export class SceneGraphService {
  private readonly filter = inject(FilterService);
  private readonly graphs = inject(GraphService);
  private readonly render = inject(RenderService);
  private readonly physics = inject(PhysicsService);
  private readonly clusterNavigation = inject(ClusterNavigationService);
  private readonly fisheye = inject(ClusterFisheyeService);
  private readonly focus = inject(ClusterFocusService);
  private readonly tabs = inject(TabsService);
  private readonly pipeline = inject(PipelineService);
  private readonly layouts = inject(LayoutCatalogService);
  private readonly filters = inject(FilterCatalogService);
  private readonly placements = inject(PlacementStoreService);
  private readonly folds = inject(VaultFoldService);

  private lastRelation: GraphModel | null = null;
  private lastHierarchy: GraphModel | null = null;
  private pendingPositions: ReadonlyMap<string, Position> | null = null;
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
        this.startOver();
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

  /**
   * The project about to be drawn: the places its nodes are to take, `kept` when an earlier session stored them, and
   * the views it is opened with.
   */
  open(positions: ReadonlyMap<string, Position> | null, kept: boolean, views: string): void {
    this.pendingPositions = positions;
    this.positionsKept = kept;
    this.openedWith = views;
    this.keepPrevious = false;
    this.fitWhenSettled = true;
  }

  /** The next drawing is laid out from scratch, and the camera fitted to it. */
  startOver(): void {
    this.pendingPositions = null;
    this.keepPrevious = false;
    this.fitWhenSettled = true;
  }

  /** Fits the camera once the layout is still. */
  fit(): void {
    this.fitWhenSettled = true;
    this.scheduleFit();
  }

  engineStopped(): void {
    // a step of a graph still appearing is not the end of the layout
    // nor is a step redrawing the nodes moved to look at a cluster: their places are not those to keep
    if (this.graphs.revealing() || this.fisheye.active) return;
    this.physics.markStopped();
    this.scheduleFit();
    this.keepPositions();
  }

  /** Draws the current project again: one place is worked out, from which the whole view is rebuilt. */
  restart(): void {
    this.pipeline.commitHiddenKinds();
    const relation = this.filter.relation();
    const hierarchy = this.filter.hierarchy();
    if (relation && hierarchy) this.rebuild(relation, hierarchy);
  }

  private previousPosition(id: string): Position | undefined {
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
  keepPositions(delay = 1000): void {
    clearTimeout(this.keepTimer);
    const keep = () => {
      const id = this.tabs.serverProject();
      if (!id || !this.graphs.ready()) return;
      const positions = new Map<string, Position>();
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

  cancelFit(): void {
    if (this.fitTimer !== null) clearTimeout(this.fitTimer);
    this.fitTimer = null;
  }
}

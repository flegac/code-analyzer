import { ROLE_EDGE_KINDS } from '../../../graph/model/code-graph';
import { Injectable, inject } from '@angular/core';
import * as THREE from 'three';
import { type ClusterBounds } from '../operations/cluster-bounds';
import { showsDetail } from '../operations/cluster-links';
import { type Scope } from '../operations/level-marks';
import { endpointId, type GraphLink } from '../../../graph/model/graph.model';
import { holdEachOther } from '../operations/enclosure';
import { type Ball, ClusterLinkMeshes } from '../../../scene/clusters/cluster-link-meshes';
import { type DrawnRegion, seenBalls } from '../spheres/drawn-spheres';
import { ClusterArrowService, plainWhenHolding } from './cluster-arrow.service';
import { type Neighbourhood, neighbourhood } from '../operations/focus';
import type { ClusterLink } from '../operations/cluster-links';
import { isUtilities } from '../../../views/operations/blocks/utilities';
import { GraphService } from '../../../graph/services/graph.service';
import { PhysicsService } from '../../placement/services/physics.service';
import { IsolationService } from './isolation.service';
import { ProblemService } from '../../../analysis/services/problem.service';
import { VisualService } from '../../../views/services/visual.service';
import { ClusterStoreService } from './cluster-store.service';
import { ClusterLevelsService } from './cluster-levels.service';

interface LinkMeshes {
  linkMeshes: ClusterLinkMeshes;
  nestedMeshes: ClusterLinkMeshes;
  projectMeshes: ClusterLinkMeshes;
}

/** What is on the screen when the arrows are drawn. */
interface LinkScene {
  around: Neighbourhood | null;
  scope: Scope | null;
  drawnByKey: ReadonlyMap<string, ClusterBounds>;
  camera: THREE.PerspectiveCamera;
  height: number;
  isolation: IsolationService;
}

/** The uses between clusters and the arrows that show them. */
@Injectable({ providedIn: 'root' })
export class ClusterRelationsService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly visual = inject(VisualService);
  private readonly problems = inject(ProblemService);
  private readonly arrows = inject(ClusterArrowService);
  private readonly store = inject(ClusterStoreService);
  private readonly levels = inject(ClusterLevelsService);

  private around: { key: string; pairs: readonly ClusterLink[]; found: Neighbourhood } | null = null;

  private kept: { all: unknown; hide: boolean; pairs: readonly ClusterLink[] } | null = null;

  /** The fewest and the most uses of the arrows between clusters now drawn: what their thickness goes from and to. */
  readonly arrowRange = this.arrows.range;

  /** The spheres the arrows between sub-clusters join: those drawn, tighter than the room the layout gave. */
  private nestedBalls(): ReadonlyMap<string, Ball> {
    const regions = this.store.drawn.regions();
    if (regions.length === 0) return this.arrows.nested().balls;
    if (this.seen?.regions !== regions) this.seen = { regions, balls: seenBalls(regions) };
    return this.seen.balls;
  }

  private seen: { regions: readonly DrawnRegion[]; balls: ReadonlyMap<string, Ball> } | null = null;

  /**
   * True for a link between nodes of two different clusters that are not both checked: the link between the
   * clusters stands for it.
   */
  hidesLink(link: GraphLink): boolean {
    if (!this.physics.config().showClusters || link.label !== 'relation' || this.visual.config().links.interCluster || ROLE_EDGE_KINDS.has(link.kind ?? '')) return false;
    const from = this.store.membership.get(endpointId(link.source));
    const to = this.store.membership.get(endpointId(link.target));
    if (from === undefined || to === undefined || from === to) return false;
    return !showsDetail(this.store.checked(), from, to);
  }

  /** Every use between the clusters drawn, for the dependency matrix. */
  exchanges(): readonly ClusterLink[] {
    return this.arrows.all(this.store.view());
  }

  /** The exchanges a cluster is shown with: the shared utilities are used from everywhere, and left out unless it is one. */
  arrowsAround(key: string): readonly ClusterLink[] {
    const all = this.arrows.all(this.store.view());
    const hide = !this.visual.config().links.utilityArrows && !isUtilities(key);
    if (this.kept?.all !== all || this.kept.hide !== hide) this.kept = { all, hide, pairs: hide ? all.filter((pair) => !isUtilities(pair.from) && !isUtilities(pair.to)) : all };
    return this.kept.pairs;
  }

  /** What the cluster looked at (under the pointer, else picked) exchanges; null when none, or with no arrows to show it. */
  neighbourhoodNow(): Neighbourhood | null {
    const key = this.store.hovered() ?? this.store.selected();
    if (key === null || !this.store.byKey.has(key) || this.store.boxed() || !this.physics.config().showClusters || !this.visual.config().links.betweenClusters) return null;
    const pairs = this.arrowsAround(key);
    if (this.around?.pairs !== pairs || this.around.key !== key) this.around = { key, pairs, found: neighbourhood(pairs, key) };
    // with nothing exchanged (the sub-projects of a view by folders), fading the rest would tell nothing
    return this.around.found.links.length > 0 ? this.around.found : null;
  }

  /** The relations of the picked cluster when it is below the first level, with the spheres their arrows join. */
  private relationsBelow(top: ReadonlyMap<string, Ball>): { key: string; links: readonly ClusterLink[]; balls: ReadonlyMap<string, Ball> } | null {
    const key = this.store.region();
    if (key === null || this.store.byKey.has(key) || this.store.boxed() || !this.physics.config().showClusters || !this.visual.config().links.betweenClusters) return null;
    const links = this.arrows.of(key, `${this.store.membershipSignature}#${this.graphs.nodes().length}`, () => new Map(this.levels.treePaths().map((path) => [path.at(-1)!.id, path.slice(0, -1).map((step) => step.id)])));
    if (links.length === 0) return null;
    const spheres = this.nestedBalls();
    const balls = new Map(links.flatMap(({ from, to }) => [from, to]).flatMap((id) => {
      const ball = top.get(id) ?? spheres.get(id);
      return ball ? [[id, ball] as const] : [];
    }));
    return { key, links, balls };
  }

  /** The arrows between clusters, sub-clusters and sub-projects, as what is looked at asks for. */
  drawLinks(
    { linkMeshes, nestedMeshes, projectMeshes }: LinkMeshes,
    { around, scope, drawnByKey, camera, height, isolation }: LinkScene,
  ): void {
    const { showClusters } = this.physics.config();
    const inScope = (id: string): boolean => scope?.clusters.has(id) ?? true;
    const below = around ? null : this.relationsBelow(drawnByKey);
    // only between what the holder holds: no arrow reaches the holder itself, nor beyond it
    const isEnd = (id: string): boolean => inScope(id) && !(scope !== null && this.levels.scopedHolders.has(id));
    const both = <T extends { from: string; to: string }>(links: readonly T[]): T[] => links.filter((link) => isEnd(link.from) && isEnd(link.to));
    if (around) linkMeshes.update(both(around.links), drawnByKey, this.store.checked(), false, around.key);
    else if (below) linkMeshes.update(both(below.links), below.balls, new Set(), false, below.key);
    else if (showClusters && this.visual.config().links.betweenClusters) linkMeshes.update(
        both(plainWhenHolding(this.arrows.between(this.store.view()), holdEachOther)).filter((pair) => !isolation.active || ((drawnByKey.get(pair.from)?.members.some((id) => isolation.touches([id])) ?? false) || (drawnByKey.get(pair.to)?.members.some((id) => isolation.touches([id])) ?? false))),
        drawnByKey,
        this.store.checked(), this.problems.judgesDirections());
    else linkMeshes.clear();
    if (!around && !below && showClusters && this.visual.config().links.betweenClusters) {
      const { links } = this.arrows.nested();
      const balls = this.nestedBalls();
      nestedMeshes.update(both(plainWhenHolding(this.arrows.visible(links, balls, camera, height, this.store.byKey), this.arrows.nestedHold())).filter((link) => scope !== null || (isolation.keepsCluster(link.from) && isolation.keepsCluster(link.to))), balls, new Set(), this.problems.judgesDirections());
    } else nestedMeshes.clear();

    const blocks = this.physics.blocks();
    if (!around && !scope && showClusters && this.visual.config().links.betweenClusters && blocks.length > 0) {
      projectMeshes.update(this.arrows.betweenProjects(this.store.view()).filter(() => !isolation.active), this.arrows.blockBalls(blocks), new Set(), this.problems.judgesDirections());
    } else projectMeshes.clear();
  }
}

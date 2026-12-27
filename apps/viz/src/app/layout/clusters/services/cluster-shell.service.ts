import { Injectable, Injector, inject } from '@angular/core';
import * as THREE from 'three';
import { ProjectFrames } from '../../../scene/clusters/project-frames';
import { ClusterToggles } from '../../../scene/clusters/cluster-toggles';
import { enclosing } from '../operations/framing';
import { ClusterLinkMeshes } from '../../../scene/clusters/cluster-link-meshes';
import { ClusterShells } from '../../../scene/clusters/cluster-shells';
import { SubClusterLabels } from '../../../scene/clusters/sub-cluster-labels';
import { ClusterFisheyeService } from './cluster-fisheye.service';
import { CameraService } from '../../../scene/services/camera.service';
import { ClusterFocusService } from './cluster-focus.service';
import { GraphService } from '../../../graph/services/graph.service';
import { PhysicsService } from '../../placement/services/physics.service';
import { IsolationService } from './isolation.service';
import { ClusterStoreService } from './cluster-store.service';
import { ClusterMeasureService } from './cluster-measure.service';
import { ClusterLevelsService } from './cluster-levels.service';
import { ClusterDetailService } from './cluster-detail.service';
import { ClusterFramesService } from './cluster-frames.service';
import { ClusterRelationsService } from './cluster-relations.service';

const LIST_REFRESH_MS = 250;

/** Without project blocks, the text of a name is this share of the side of the biggest cluster (the share a project title has of its block). */
const NAME_REFERENCE_SHARE = 0.07;

/** The clusters as things of the scene: drawn as spheres around their nodes (when asked), named, linked by one link
 * for each pair. This is the loop that draws them at every frame. */
@Injectable({ providedIn: 'root' })
export class ClusterShellService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly camera = inject(CameraService);
  private readonly focus = inject(ClusterFocusService);
  private readonly injector = inject(Injector);
  private readonly fisheye = inject(ClusterFisheyeService);
  private readonly store = inject(ClusterStoreService);
  private readonly measure = inject(ClusterMeasureService);
  private readonly levels = inject(ClusterLevelsService);
  private readonly details = inject(ClusterDetailService);
  private readonly framing = inject(ClusterFramesService);
  private readonly relations = inject(ClusterRelationsService);

  /** Adds the shells to the scene and starts following them; returns a function undoing it. */
  start(): () => void {
    const shells = new ClusterShells();
    const frames = new ProjectFrames();
    const toggles = new ClusterToggles();
    this.store.frames = frames;
    this.store.toggles = toggles;
    const linkMeshes = new ClusterLinkMeshes();
    const nestedMeshes = new ClusterLinkMeshes(true);
    const projectMeshes = new ClusterLinkMeshes();
    const subLabels = new SubClusterLabels();
    this.store.subLabels = subLabels;
    this.store.shells = shells;
    const graph = this.graphs.graph;
    graph.scene().add(shells.group, frames.group, toggles.group, linkMeshes.group, nestedMeshes.group, projectMeshes.group, subLabels.group);

    let frame = requestAnimationFrame(function loop() {
      tick();
      frame = requestAnimationFrame(loop);
    });
    const tick = () => this.tick(shells, linkMeshes, nestedMeshes, projectMeshes);
    const listTimer = setInterval(() => this.store.publish(), LIST_REFRESH_MS);

    return () => {
      cancelAnimationFrame(frame);
      clearInterval(listTimer);
      graph.scene().remove(shells.group, frames.group, toggles.group, linkMeshes.group, nestedMeshes.group, projectMeshes.group, subLabels.group);
      shells.dispose();
      frames.clear();
      toggles.dispose();
      projectMeshes.dispose();
      linkMeshes.dispose();
      nestedMeshes.dispose();
      subLabels.dispose();
      this.store.reset();
      this.details.forgetDetail();
      this.store.dropSelection();
    };
  }

  private tick(shells: ClusterShells, linkMeshes: ClusterLinkMeshes, nestedMeshes: ClusterLinkMeshes, projectMeshes: ClusterLinkMeshes): void {
    const { showClusters, showClusterNames } = this.physics.config();
    if (!this.graphs.ready() || !(showClusters || showClusterNames)) {
      if (this.store.bounds.length > 0) {
        this.store.bounds = [];
        this.store.byKey = new Map();
        this.store.updateMembership();
        shells.clear();
        linkMeshes.clear();
        nestedMeshes.clear();
        projectMeshes.clear();
        this.store.subLabels?.clear();
        this.store.toggles?.clear();
      }
      this.details.openAll(shells);
      return;
    }

    const nodes = this.graphs.revealing() ? this.graphs.nodes().filter((node) => Number.isFinite(node.x + node.y + node.z)) : this.graphs.nodes();
    const now = performance.now();
    if (this.fisheye.update(this.levels.lookNow(), this.levels.seen(), now)) {
      // spheres and names follow the nodes at every frame while they move
      this.store.drawn.invalidate();
      this.measure.measuredAt = -Infinity;
    }
    this.measure.remeasure(nodes, now);

    const isolation = this.injector.get(IsolationService);
    const scope = this.levels.scopeNow();
    const inScope = (id: string): boolean => scope?.clusters.has(id) ?? true;
    const drawn = scope
      ? this.store.bounds.filter((cluster) => inScope(cluster.key))
      : isolation.active ? this.store.bounds.filter((cluster) => isolation.showsAny(cluster.members)) : this.store.bounds;
    const drawnByKey = scope || isolation.active ? new Map(drawn.map((cluster) => [cluster.key, cluster] as const)) : this.store.byKey;
    this.camera.limit(scope && !this.store.boxed() && drawn.length > 0 ? enclosing(drawn) : null);
    const camera = this.graphs.graph.camera() as THREE.PerspectiveCamera;
    const screen = this.graphs.graph.renderer().domElement;
    const focused = this.store.selected() !== null || this.focus.scope().length > 0;
    const boundaries = showClusters && this.physics.config().constraints.showSpheres;
    const reference = this.nameReference();
    const around = this.relations.neighbourhoodNow();
    const lit = around?.lit;
    const namedByItself = this.framing.namedByItsCard(camera, screen.clientHeight);
    shells.update(drawn, this.store.colors, this.store.selected(), this.store.checked(), {
      namedByItself,
      lit,
      spheres: boundaries,
      sphereColors: this.physics.config().constraints.sphereColors,
      names: showClusterNames,
      framed: this.store.framed(),
      // the name of the one holding the cluster looked at would be written over it: it goes to its edge
      crowned: this.fisheye.active ? this.details.holderCluster() : null,
      view: { camera, width: Math.max(1, screen.clientWidth), height: Math.max(1, screen.clientHeight) },
      focused,
      reference,
    });
    this.framing.drawFrames(drawn);
    this.framing.drawToggles(drawn);
    this.details.judgeDetail(shells, camera, screen.clientHeight, nodes, lit);
    const levels = this.levels.levelsNow();
    // around an element walked to, what holds its cluster is out of the view: no ring for it
    shells.showLevels(levels && this.store.region() === null ? { ...levels, parent: null } : levels, camera);
    this.levels.framedProject.set(scope ? this.levels.scopedProject : undefined);
    const subs = scope
      ? this.details.subLabelsOf().filter((sub) => inScope(sub.id))
      : this.details.subLabelsOf().filter((sub) => isolation.keepsCluster(sub.id) || (this.details.detailed && this.details.keptSpheres.has(sub.id)))
        .filter((sub) => !lit || lit.has(this.details.sphereCluster.get(sub.id) ?? ''));
    if (showClusterNames) this.store.subLabels?.update(subs, { camera, width: Math.max(1, screen.clientWidth), height: Math.max(1, screen.clientHeight), focused, reference }, this.store.checked());
    else this.store.subLabels?.clear();
    const bubbles = !scope && this.details.detailed && showClusterNames ? subs.filter((one) => this.store.subLabels?.shows(one.id)) : subs;
    shells.showSubBubbles(boundaries ? bubbles : [], this.physics.config().constraints.sphereColors);
    this.relations.drawLinks({ linkMeshes, nestedMeshes, projectMeshes }, { around, scope, drawnByKey, camera, height: screen.clientHeight, isolation });

    const selected = this.store.byKey.get(this.store.selected() ?? '');
    if (!selected) {
      if (this.store.selected() !== null) this.store.dropSelection();
    } else if (!scope) this.camera.follow(selected.center);
  }

  /** Height of the text of a project title; with no project block, a share of the biggest cluster. */
  private nameReference(): number {
    const blocks = this.physics.blocks();
    if (blocks.length > 0) return Math.max(...blocks.map((block) => block.caption.lineHeight));
    return NAME_REFERENCE_SHARE * 2 * Math.max(0, ...this.store.bounds.map((cluster) => cluster.radius));
  }
}

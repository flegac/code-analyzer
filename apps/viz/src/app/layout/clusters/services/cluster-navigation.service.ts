import { Injectable, inject } from '@angular/core';
import * as THREE from 'three';
import { boxAround, enclosing } from '../operations/framing';
import { ClusterFisheyeService } from './cluster-fisheye.service';
import { CameraService } from '../../../scene/services/camera.service';
import { contextOf, radiusAround } from '../operations/focus';
import { ClusterFocusService } from './cluster-focus.service';
import { ClusterService } from './cluster.service';
import { ancestorIds } from '../../../graph/operations/detail-cut';
import { GraphService } from '../../../graph/services/graph.service';
import { PhysicsService } from '../../placement/services/physics.service';
import { ClusterStoreService } from './cluster-store.service';
import { ClusterLevelsService } from './cluster-levels.service';
import { ClusterRelationsService } from './cluster-relations.service';

/** Room left around a cluster that is brought into view. */
const FIT_PADDING = 1.15;

const DOUBLE_CLICK_MS = 400;

/** How far, in normalised device coordinates, the second click of a double click may be from the first. */
const DOUBLE_CLICK_REACH = 0.015;

/** How often the pointer is judged, and how much of the half height of the screen a sphere pointed at may take. */
const HOVER_EVERY_MS = 80;

const HOVER_MAX_SHARE = 0.6;

/** Goes to a cluster: from a click or the pointer on the scene, from a list or an action; the camera follows. */
@Injectable({ providedIn: 'root' })
export class ClusterNavigationService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly camera = inject(CameraService);
  private readonly focus = inject(ClusterFocusService);
  private readonly grouping = inject(ClusterService);
  private readonly fisheye = inject(ClusterFisheyeService);
  private readonly store = inject(ClusterStoreService);
  private readonly levels = inject(ClusterLevelsService);
  private readonly relations = inject(ClusterRelationsService);

  private hoveredAt = 0;

  private lastName: { id: string; at: number; x: number; y: number } | null = null;

  /** Stays inside `holder` with its element `node` picked, the holder filling the view. */
  enter(node: string, holder: string): void {
    this.store.entered.set({ node, holder });
    const sphere = this.levels.levelsNow()?.current;
    if (sphere && !this.fisheye.active) this.camera.fitSphere(sphere.center, sphere.radius * FIT_PADDING);
  }

  select(key: string): void {
    const cluster = this.store.byKey.get(key);
    if (!cluster) return;
    this.graphs.select(null);
    // asked for again while shown with its neighbours: the cluster alone, closer
    const alone = this.store.selected() === key && this.store.withContext === key;
    this.store.selected.set(key);
    this.store.region.set(key);
    this.store.withContext = alone ? null : key;
    const inView = this.levels.scopeNow()?.clusters;
    this.fisheye.frame();
    // at the outermost level, what holds the cluster is its sub-project: all the clusters of it are framed, the same
    // view from one to the next; deeper, the fisheye frames the sphere holding the cluster
    if (inView && !alone) {
      const { center, radius } = enclosing(this.store.bounds.filter((other) => inView.has(other.key)));
      this.camera.fitSphere(center, radius * FIT_PADDING);
    } else {
      // rectangles in a plane: the cluster with those it exchanges most with
      const around = alone ? [] : contextOf(this.relations.arrowsAround(key), key).flatMap((other) => this.store.byKey.get(other) ?? []);
      this.camera.fitSphere(cluster.center, radiusAround(cluster, around) * FIT_PADDING);
    }
  }

  /** Back to the whole graph. */
  showAll(): void {
    this.store.dropSelection();
    this.fitScene();
  }

  /** Resets the view: the drawing plane faces the screen and the whole scene is in view (the sphere holding every cluster when there are some, else the nodes). */
  fitScene(durationMs = 25): void {
    this.camera.faceScreen();
    const blocks = this.physics.blocks();
    const root = this.physics.solarClusters().find((cluster) => cluster.parent === null);
    if (blocks.length > 0) {
      // the sub-projects are blocks side by side: the view takes them all
      const { center, width, height } = boxAround([...blocks, ...this.physics.languageBoxes()]);
      this.camera.fitBox(center, width, height);
    } else if (root) this.camera.fitSphere(root.center, root.radius);
    else this.camera.zoomToFit(durationMs);
  }

  /** The checked clusters in view, or the whole scene when none is checked. */
  fit(): void {
    if (this.store.checked().size > 0) this.fitChecked();
    else this.showAll();
  }

  /** Moves the camera to the checked clusters together. */
  fitChecked(): void {
    const checked = this.store.bounds.filter((cluster) => this.store.checked().has(cluster.key));
    if (checked.length === 0) return;
    const { center, radius } = enclosing(checked);
    this.store.dropSelection();
    this.camera.fitSphere(center, radius * FIT_PADDING);
  }

  /**
   * Narrows the view to the checked clusters (the one followed when none is checked) and shows the clusters inside
   * them. Only clusters made of the hierarchy can be opened.
   */
  openChecked(): void {
    // made of the hierarchy, the key of a cluster at any level is its id in it
    const ids = this.store.checked().size > 0 ? [...this.store.checked()] : this.store.selected() ? [this.store.selected()!] : [];
    this.openIds(ids);
  }

  /** Narrows the view to these clusters of the hierarchy, whatever their level. */
  openIds(ids: readonly string[]): void {
    if (this.grouping.state().groupBy !== 'hierarchy' || ids.length === 0) return;
    this.store.checked.set(new Set());
    this.store.dropSelection();
    this.focus.open(ids);
  }

  /** The sphere holding the displayed nodes inside a cluster of the hierarchy, whatever its level. */
  regionOf(id: string): { center: { x: number; y: number; z: number }; radius: number } | null {
    const inside = this.graphs.nodes().filter((node) => (node.id === id || ancestorIds(node.id).includes(id)) && Number.isFinite(node.x + node.y + node.z));
    if (inside.length === 0) return null;
    const { center, radius } = enclosing(inside.map((node) => ({ center: { x: node.x, y: node.y, z: node.z }, radius: this.store.extentOf(node) })));
    return { center, radius: Math.max(radius, 1) };
  }

  /** Brings a cluster of any level into view. */
  /** The camera turns around the middle of cluster `id`. */
  pivotOnCluster(id: string): void {
    const center = this.store.byKey.get(id)?.center ?? this.physics.solarClusters().find((cluster) => cluster.id === id)?.center;
    if (center) this.camera.pivotOn(center);
  }

  fitCluster(id: string): void {
    const cluster = this.store.byKey.get(id);
    if (cluster) {
      this.select(id);
      return;
    }
    // a sub-cluster is a sphere of its own, whatever it is made of
    const region = this.physics.solarClusters().find((solar) => solar.id === id) ?? this.regionOf(id);
    if (!region) return;
    const alone = this.store.region() === id && this.store.withContext === id;
    this.store.mark(id);
    this.store.withContext = alone ? null : id;
    const holder = alone ? undefined : this.levels.levelsNow()?.parent;
    const framed = holder ?? region;
    this.camera.fitSphere(framed.center, framed.radius * FIT_PADDING);
    this.fisheye.frame();
  }

  /**
   * Acts on the name under a click (`pointer` in normalised device coordinates): its tick checks the cluster, the rest
   * of it follows the cluster. True when there is a name there, whatever is behind it.
   */
  pickName(pointer: { x: number; y: number }): boolean {
    const shells = this.store.shells;
    if (!shells || !this.graphs.ready()) return false;

    // the first click of a double click moved the camera: the second one is judged by where it lands, not by what is there now
    const previous = this.lastName;
    this.lastName = null;
    if (previous && performance.now() - previous.at < DOUBLE_CLICK_MS && Math.hypot(pointer.x - previous.x, pointer.y - previous.y) < DOUBLE_CLICK_REACH) {
      this.openIds([previous.id]);
      return true;
    }

    const camera = this.graphs.graph.camera();
    const hit = shells.nameAt(pointer, camera);
    const sub = hit ? null : this.store.subLabels?.nameAt(pointer, camera);
    const found = hit ? { id: hit.key, onTick: hit.onTick } : sub;
    if (!found) return false;
    // only the clusters that are drawn as such can be ticked; a sub-cluster is brought into view
    if (found.onTick && (this.store.byKey.has(found.id) || this.grouping.state().groupBy === 'hierarchy')) {
      this.store.toggleChecked(found.id);
      return true;
    }
    this.lastName = { id: found.id, at: performance.now(), x: pointer.x, y: pointer.y };
    this.fitCluster(found.id);
    return true;
  }

  /** Acts on the cluster under a click at `pointer` (in normalised device coordinates): follows it, or checks it; true when there is one. */
  pick(pointer: { x: number; y: number }, toggle = false): boolean {
    const key = this.clusterAt(pointer);
    if (key === null) return false;
    if (toggle) this.store.toggleChecked(key);
    else this.select(key);
    return true;
  }

  /**
   * Looks at the cluster whose name or sphere is under the pointer; null when the pointer leaves. A sphere filling the
   * screen is what one is inside of, not what one points at.
   */
  hover(pointer: { x: number; y: number } | null): void {
    const now = performance.now();
    if (pointer && now - this.hoveredAt < HOVER_EVERY_MS) return;
    this.hoveredAt = now;
    this.store.hovered.set(pointer ? this.hoveredKey(pointer) : null);
  }

  private hoveredKey(pointer: { x: number; y: number }): string | null {
    if (!this.store.shells || !this.graphs.ready()) return null;
    const camera = this.graphs.graph.camera() as THREE.PerspectiveCamera;
    const named = this.store.shells.nameAt(pointer, camera);
    if (named) return named.key;
    const cluster = this.store.byKey.get(this.clusterAt(pointer) ?? '');
    if (!cluster) return null;
    const distance = camera.position.distanceTo(new THREE.Vector3(cluster.center.x, cluster.center.y, cluster.center.z));
    const share = cluster.radius / (Math.max(distance, 1e-6) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    return share < HOVER_MAX_SHARE ? cluster.key : null;
  }

  /** Whether a cluster name is under `pointer`: it can be clicked. */
  overName(pointer: { x: number; y: number }): boolean {
    if (!this.store.shells || !this.graphs.ready()) return false;
    const camera = this.graphs.graph.camera();
    return this.store.shells.nameAt(pointer, camera) !== null || (this.store.subLabels?.nameAt(pointer, camera) ?? null) !== null;
  }

  /** The cluster drawn in front at `pointer` (in normalised device coordinates), if any. */
  clusterAt(pointer: { x: number; y: number }): string | null {
    const shells = this.store.shells;
    if (!shells) return null;
    const camera = this.graphs.graph.camera();
    const origin = new THREE.Vector3();
    camera.getWorldPosition(origin);
    const direction = new THREE.Vector3(pointer.x, pointer.y, 0.5).unproject(camera).sub(origin).normalize();

    // the sphere met first is the one that is seen in front
    const [nearest] = shells.hits(origin, direction);
    return nearest !== undefined && this.store.byKey.has(nearest) ? nearest : null;
  }
}
